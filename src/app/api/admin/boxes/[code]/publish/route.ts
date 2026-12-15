import { getCurrentShopId, shopSaleWhere } from '@/lib/core/shop'
import { NextResponse } from 'next/server'
import { prisma } from '@/lib/core/prisma'
import { requireAdmin } from '@/lib/core/current-user'
import { revalidateBox } from '@/lib/box/catalog'
import { lockBox } from '@/lib/core/box-lock'
import { serverErrorMessage } from '@/lib/core/api-error'

// 公開給玩家 / 取消公開  body: { publish: boolean }
// - 公開：準備中（DRAFT）→ 開放（OPEN），之後能否下單依開放 / 截止時間判斷；至少要有一張卡
// - 取消公開：開放（OPEN）→ 準備中，只限還沒有人下過單的卡盒（有人下單就不能藏起來，要停止請用封存）
// - 準備中時曾直接導出露天的卡盒：公開前必須確認開出張數（body.confirmRutenExported = true），
//   否則群友可能預購到已在露天賣掉的卡
export async function POST(request: Request, { params }: { params: Promise<{ code: string }> }) {
    try {
        const auth = await requireAdmin()
        if ('error' in auth) return auth.error

        const body = await request.json().catch(() => ({}))
        if (typeof body?.publish !== 'boolean') {
            return NextResponse.json({ success: false, error: '參數錯誤' }, { status: 400 })
        }

        const { code } = await params
        // box：這盒的販售（目前一盒一次販售）
        const box = await prisma.sale.findFirst({
            where: await shopSaleWhere(code),
            select: { id: true, boxId: true, status: true, openAt: true, closeAt: true, box: { select: { _count: { select: { cards: true } } } } },
        })
        if (!box) return NextResponse.json({ success: false, error: '找不到此卡盒' }, { status: 404 })

        const [from, to] = body.publish ? ['DRAFT', 'OPEN'] : ['OPEN', 'DRAFT']
        if (box.status !== from) {
            return NextResponse.json(
                { success: false, error: body.publish ? '只有準備中的卡盒可以公開' : '只有開放中的卡盒可以取消公開' },
                { status: 409 }
            )
        }
        if (body.publish && box.box._count.cards === 0) {
            return NextResponse.json({ success: false, error: '還沒有任何卡片，請先匯入或新增卡片再公開' }, { status: 409 })
        }
        // 開團要有預購時間（不開團、直接上露天的可以不填），且截止時間必須在未來
        if (body.publish && (!box.openAt || !box.closeAt)) {
            return NextResponse.json({ success: false, error: '請先在卡盒資料填好預購開放與截止時間再公開' }, { status: 409 })
        }
        if (body.publish && box.closeAt && new Date() >= box.closeAt) {
            return NextResponse.json({ success: false, error: '截止時間已經過了，請先修改預購時間再公開' }, { status: 409 })
        }
        if (body.publish && body.confirmRutenExported !== true) {
            const exported = await prisma.auditLog.count({ where: { saleId: box.id, actionType: 'RUTEN_EXPORT' } })
            if (exported > 0) {
                return NextResponse.json(
                    {
                        success: false,
                        error: '這盒曾直接導出露天上架，公開前請先確認開出張數（露天賣掉的卡要先扣掉），再重新按公開',
                        needsRutenConfirm: true,
                    },
                    { status: 409 }
                )
            }
        }

        const updated = await prisma.$transaction(async (tx) => {
            // 鎖住販售：避免取消公開檢查「無訂單」到寫入之間剛好有群友送出下單
            const current = await lockBox(tx, box.id)
            if (!current || current.status !== from) return 'CHANGED'
            if (body.publish && (!current.openAt || !current.closeAt || new Date() >= current.closeAt)) return 'EXPIRED'
            // 取消公開前在交易中再確認沒有訂單，避免檢查後剛好有人下單
            if (!body.publish && (await tx.order.count({ where: { saleId: box.id } })) > 0) return 'HAS_ORDERS'
            // 公開 = 開團預購
            const r = await tx.sale.updateMany({
                where: { id: box.id, status: from },
                data: body.publish ? { status: to, kind: 'PREORDER' } : { status: to },
            })
            if (r.count === 0) return 'CHANGED'
            await tx.auditLog.create({
                data: {
                    shopId: await getCurrentShopId(),
                    boxId: box.boxId,
                    saleId: box.id,
                    actorUserId: auth.user.id,
                    actionType: body.publish ? 'BOX_PUBLISH' : 'BOX_UNPUBLISH',
                    beforeVal: { status: from },
                    afterVal: { status: to },
                },
            })
            return 'OK'
        })
        if (updated === 'EXPIRED') {
            return NextResponse.json({ success: false, error: '截止時間已經過了，請先修改預購時間再公開' }, { status: 409 })
        }
        if (updated === 'HAS_ORDERS') {
            return NextResponse.json(
                { success: false, error: '已經有玩家下單，不能取消公開；要停止請用「結束這次預購」' },
                { status: 409 }
            )
        }
        if (updated === 'CHANGED') {
            return NextResponse.json({ success: false, error: '卡盒狀態剛剛有變動，請重新整理' }, { status: 409 })
        }

        // 管理員按下公開後通常會馬上點進去看，這裡立即過期（罕見操作，不會造成快取擊穿）
        revalidateBox(code, true)
        return NextResponse.json({
            success: true,
            message: body.publish ? '已公開，玩家可以在大廳看到此卡盒' : '已取消公開，玩家看不到此卡盒',
        })
    } catch (error: any) {
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}
