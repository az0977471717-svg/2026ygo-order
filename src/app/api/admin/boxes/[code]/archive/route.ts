import { getCurrentShopId, saleIdParam, shopSaleWhere, userNameSelect } from '@/lib/core/shop'
import { memberDisplayName } from '@/lib/box/display-name'
import { NextResponse } from 'next/server'
import { prisma } from '@/lib/core/prisma'
import { requireAdmin } from '@/lib/core/current-user'
import { revalidateBox } from '@/lib/box/catalog'
import { pendingReturnWhere } from '@/lib/returns/returns'
import { serverErrorMessage } from '@/lib/core/api-error'
import { BoxConflict, lockBox } from '@/lib/core/box-lock'
import { disabledBuyerWhere, UNPAID_ALLOCATED } from '@/lib/members/disabled-where'

// 結束販售 / 取消結束  body: { archive: boolean }；網址帶 ?sale= 是指定那一次（上架露天），沒帶是這盒的單卡預購
// - 結束：狀態改為 ARCHIVED，記住原本的狀態，列入這盒的販售紀錄
//   單卡預購結束後玩家只能結帳，不能下單、取消或退卡；大廳不再顯示
//   有退卡申請待審核時不能結束（玩家結束後無法撤回申請，會卡住結帳）
// - 取消結束：恢復結束前的狀態（畫面上不提供，結束的販售不再恢復；保留給管理員按錯時由系統處理）
export async function POST(request: Request, { params }: { params: Promise<{ code: string }> }) {
    try {
        const auth = await requireAdmin()
        if ('error' in auth) return auth.error

        const body = await request.json().catch(() => ({}))
        if (typeof body?.archive !== 'boolean') {
            return NextResponse.json({ success: false, error: '參數錯誤' }, { status: 400 })
        }

        const { code } = await params
        const box = await prisma.sale.findFirst({
            where: await shopSaleWhere(code, saleIdParam(request)),
            select: { id: true, boxId: true, kind: true, status: true, statusBeforeArchive: true, allocatedAt: true },
        })
        if (!box) {
            return NextResponse.json({ success: false, error: '找不到這次販售' }, { status: 404 })
        }

        // 鎖住這次販售後在交易裡重新檢查（避免檢查完剛好有人申請退卡、或同時按兩次）
        await prisma.$transaction(async (tx) => {
            const cur = await lockBox(tx, box.id)
            if (!cur) throw new BoxConflict('找不到這次販售')
            const latest = await tx.sale.findUniqueOrThrow({ where: { id: box.id }, select: { status: true, statusBeforeArchive: true, allocatedAt: true } })
            let after: { status: string; statusBeforeArchive: string | null }
            if (body.archive) {
                if (latest.status === 'ARCHIVED') throw new BoxConflict('這次販售已經結束了')
                const pending = await tx.orderCardTicket.count({ where: pendingReturnWhere(box.id) })
                if (pending > 0) throw new BoxConflict(`還有 ${pending} 筆退卡申請待審核，請先審核完再結束`)
                // 停用的會員不能拿到卡：結束後卡無法重新分配，要先代為退卡（正常停用流程已一起退回，這裡是最後防線）
                const shopId = await getCurrentShopId()
                const disabledUnpaid = await tx.orderCardTicket.findMany({
                    where: { ...UNPAID_ALLOCATED, order: { saleId: box.id, ...disabledBuyerWhere(shopId) } },
                    distinct: ['orderId'],
                    select: { order: { select: { user: { select: userNameSelect(shopId) } } } },
                })
                if (disabledUnpaid.length > 0) {
                    const names = disabledUnpaid.map((t) => memberDisplayName(t.order.user)).join('、')
                    throw new BoxConflict(`停用的會員「${names}」還有配到、沒結帳的卡，請先到退卡頁代為退卡再結束`)
                }                after = { status: 'ARCHIVED', statusBeforeArchive: latest.status }
            } else {
                if (latest.status !== 'ARCHIVED') throw new BoxConflict('這次販售沒有結束')
                // 露天上架同時只能有一次進行中：恢復前確認這盒沒有另一次露天上架正在進行
                if (box.kind === 'STOCK') {
                    const others = await tx.sale.count({ where: { boxId: box.boxId, kind: 'STOCK', status: { not: 'ARCHIVED' }, id: { not: box.id } } })
                    if (others > 0) throw new BoxConflict('這盒已經有另一次露天上架正在進行，不能恢復這一次')
                }
                // 舊資料沒有記錄封存前狀態時：已公布配卡 → 剩卡加購，否則 → 依時間判斷的預購 / 加購
                const restored = latest.statusBeforeArchive ?? (latest.allocatedAt ? 'ALLOCATING' : 'OPEN')
                after = { status: restored, statusBeforeArchive: null }
            }
            await tx.sale.update({ where: { id: box.id }, data: after })
            await tx.auditLog.create({
                data: {
                    shopId: await getCurrentShopId(),
                    boxId: box.boxId,
                    saleId: box.id,
                    actorUserId: auth.user.id,
                    actionType: body.archive ? 'BOX_ARCHIVE' : 'BOX_UNARCHIVE',
                    beforeVal: { status: latest.status, statusBeforeArchive: latest.statusBeforeArchive },
                    afterVal: after,
                },
            })
            return null
        })

        revalidateBox(code)
        return NextResponse.json({
            success: true,
            message: body.archive
                ? box.kind === 'STOCK'
                    ? '已結束這次露天上架'
                    : '已結束單卡預購，群友只能結帳，大廳不再顯示'
                : '已取消結束',
        })
    } catch (error) {
        if (error instanceof BoxConflict) return NextResponse.json({ success: false, error: error.message }, { status: error.status })
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}
