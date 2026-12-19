import { getCurrentShopId, shopSaleWhere } from '@/lib/core/shop'
import { NextResponse } from 'next/server'
import { prisma } from '@/lib/core/prisma'
import { requireAdmin } from '@/lib/core/current-user'
import { revalidateBox } from '@/lib/box/catalog'
import { serverErrorMessage } from '@/lib/core/api-error'
import { BoxConflict, lockBox } from '@/lib/core/box-lock'

// 群內剩卡加購開關（公布配卡後）  body: { open: boolean }
// - 關閉：群友不能再自己買剩卡（例如剩卡轉上露天，避免兩邊重複賣出）；管理員代加不受影響
// - 重新開放：前端會先提醒「露天賣掉的卡要先到開盒配卡調低開出張數」
// 開關都寫入操作紀錄（LEFTOVER_SALE_CLOSE / LEFTOVER_SALE_OPEN），並清除卡盒頁與大廳快取
export async function POST(request: Request, { params }: { params: Promise<{ code: string }> }) {
    try {
        const auth = await requireAdmin()
        if ('error' in auth) return auth.error

        const body = await request.json().catch(() => ({}))
        if (typeof body?.open !== 'boolean') {
            return NextResponse.json({ success: false, error: '參數錯誤' }, { status: 400 })
        }
        const { code } = await params
        const box = await prisma.sale.findFirst({
            where: await shopSaleWhere(code),
            select: { id: true, boxId: true, status: true, allocatedAt: true, leftoverClosedAt: true },
        })
        if (!box) return NextResponse.json({ success: false, error: '找不到此卡盒' }, { status: 404 })
        if (box.status === 'ARCHIVED') {
            return NextResponse.json({ success: false, error: '這盒的單卡預購已結束，無法更改剩卡加購狀態' }, { status: 409 })
        }
        if (box.status !== 'ALLOCATING' || !box.allocatedAt) {
            return NextResponse.json({ success: false, error: '公布配卡後才有群內剩卡加購' }, { status: 409 })
        }

        const open: boolean = body.open
        // 鎖住這次販售後再確認狀態（避免同時被結束），條件更新：同時按兩次時只有一次會生效
        const changed = await prisma.$transaction(async (tx) => {
            const cur = await lockBox(tx, box.id)
            if (!cur || cur.status === 'ARCHIVED') throw new BoxConflict('這盒的單卡預購已結束，無法更改剩卡加購狀態')
            const updated = await tx.sale.updateMany({
                where: { id: box.id, leftoverClosedAt: open ? { not: null } : null },
                data: { leftoverClosedAt: open ? null : new Date() },
            })
            if (updated.count === 0) return false
            await tx.auditLog.create({
                data: {
                    shopId: await getCurrentShopId(),
                    boxId: box.boxId,
                    saleId: box.id,
                    actorUserId: auth.user.id,
                    actionType: open ? 'LEFTOVER_SALE_OPEN' : 'LEFTOVER_SALE_CLOSE',
                    beforeVal: { leftoverClosedAt: box.leftoverClosedAt?.toISOString() ?? null },
                },
            })
            return true
        })
        if (changed) revalidateBox(code)
        return NextResponse.json({
            success: true,
            message: open ? '已重新開放群內剩卡加購' : '已關閉群內剩卡加購（管理員仍可代加）',
        })
    } catch (error) {
        if (error instanceof BoxConflict) return NextResponse.json({ success: false, error: error.message }, { status: error.status })
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}
