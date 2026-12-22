import 'server-only'

import type { Prisma } from '@/generated/prisma/client'
import { getCurrentShopId } from '@/lib/core/shop'
import { BoxConflict, lockBox } from '@/lib/core/box-lock'
import { groupIdsBy } from '@/lib/core/group-ids'

// 群內現貨一張訂單的結帳（群友自己按；2c 起店長代結帳共用）：交易由呼叫端開
// - 一張訂單結一次：金額是這張訂單還有效的卡、下單價（ordered_price）加總；結帳時把下單價複製到 unit_price_snapshot
//   （unit_price_snapshot 維持「已結帳鎖定」的意思，結帳、代退、停用退回的判斷都跟預購一樣）
// - 群內現貨沒有補結帳：結帳後再買會開新的一張訂單（lib/shop/place-shop-order）
// - 群內現貨停止後，沒結帳的照樣能結帳
// expectedTotal：畫面上看到的金額；跟重新計算的不同時拒絕（例如剛好被店長代為退卡）
// 鎖這次群內現貨的販售：跟下單（同一張訂單加卡）、代為退卡依序執行
export type ShopCheckoutResult = { error: string; status: number; code?: string } | { total: number; qty: number; orderId: number; round: number }

export async function shopCheckoutInTx(
    tx: Prisma.TransactionClient,
    sale: { id: number; boxId: number },
    orderId: number,
    userId: string,
    actorId: string,
    expectedTotal: number,
    byAdmin = false
): Promise<ShopCheckoutResult> {
    if (!(await lockBox(tx, sale.id))) return { error: '找不到此卡盒', status: 404 }
    const order = await tx.order.findFirst({
        where: { id: orderId, saleId: sale.id, userId },
        select: {
            id: true,
            round: true,
            checkedOutAt: true,
            tickets: { where: { status: 'ACTIVE' }, select: { id: true, orderedPrice: true, unitPriceSnapshot: true } },
        },
    })
    if (!order) return { error: '找不到這張訂單', status: 404 }
    if (order.checkedOutAt) return { error: '這張訂單已經結帳過了', status: 409 }
    if (order.tickets.length === 0) return { error: '這張訂單沒有卡，不需要結帳', status: 409 }
    // 下單價一定有（群內現貨下單時寫入）；保險起見沒有就擋，不要用 0 元結帳
    if (order.tickets.some((t) => t.orderedPrice === null)) return { error: '這張訂單有卡沒有價格，請聯絡店長', status: 409 }

    const total = order.tickets.reduce((sum, t) => sum + (t.orderedPrice ?? 0), 0)
    if (total !== expectedTotal) {
        return { error: `金額有變動，目前金額為 $${total.toLocaleString('zh-TW')}，請確認後再結帳`, status: 409, code: 'PRICE_CHANGED' }
    }

    const now = new Date()
    const updated = await tx.order.updateMany({ where: { id: order.id, checkedOutAt: null }, data: { checkedOutAt: now, checkoutTotal: total } })
    if (updated.count === 0) throw new BoxConflict('這張訂單已經結帳過了')
    let locked = 0
    for (const [price, ids] of groupIdsBy(order.tickets, (t) => t.orderedPrice as number, (t) => t.id)) {
        const r = await tx.orderCardTicket.updateMany({
            where: { id: { in: ids }, status: 'ACTIVE', unitPriceSnapshot: null },
            data: { unitPriceSnapshot: price },
        })
        locked += r.count
    }
    if (locked !== order.tickets.length) throw new BoxConflict('訂單剛剛有變動，請重新整理後再結帳')

    await tx.auditLog.create({
        data: {
            shopId: await getCurrentShopId(),
            boxId: sale.boxId,
            saleId: sale.id,
            actorUserId: actorId,
            targetUserId: userId,
            actionType: 'ORDER_CHECKOUT',
            ticketIds: order.tickets.map((t) => t.id),
            afterVal: {
                shop: true,
                round: order.round,
                checkedOutAt: now,
                total,
                prices: Object.fromEntries(order.tickets.map((t) => [t.id, t.orderedPrice])),
                ...(byAdmin && { byAdmin: true }),
            },
        },
    })
    return { total, qty: order.tickets.length, orderId: order.id, round: order.round }
}
