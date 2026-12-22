import 'server-only'

import { prisma } from '@/lib/core/prisma'
import { lockSaleInBox } from '@/lib/core/box-lock'
import { submissionItemsKey } from '@/lib/order/submission'
import { OrderConflict, findSubmission, isUniqueViolation, type OrderItem, type PlaceOrderResult } from '@/lib/order/place-order'
import { shopState } from '@/lib/shop/shop-rules'
import { buyable, shopStock } from '@/lib/shop/shop-stock'

// 群內現貨下單（群友自己買 /api/order，2c 起店長代加也走這裡）
// 1 鎖玩家（共享鎖，順序跟預購下單一樣：先玩家、後卡盒）→ 鎖卡盒與所有販售（lockSaleInBox：跟調低開出張數、追加開盒、
//   重新公布、庫存操作依序執行，不會超賣）
// 2 群內現貨要開放中（公布時間已到、沒停止）；店長代加在停止後也可以
// 3 每個品項：要有張數、有價格，而且價格要跟群友畫面上看到的一樣（seenPrices）：
//   店長剛改過現貨價就整筆不送，回 409 PRICE_CHANGED，畫面更新價格後讓群友確認再送
// 4 放進群友還沒結帳、還沒交卡的那張群內現貨訂單；沒有（都結帳了或已交卡）就開新的一張（round + 1）
// 5 明細直接算配到，下單價寫在 ordered_price（結帳時才複製到 unit_price_snapshot）
// 群內現貨買了不能自己退（價格已定，無反悔期），有問題找店長代為退卡
// 冪等跟預購一樣（submissionKey，order_submissions）
export class ShopPriceChanged extends OrderConflict {
    code = 'PRICE_CHANGED' as const
}

export async function placeShopOrder(input: {
    userId: string
    shopSaleId: number
    boxId: number
    items: OrderItem[]
    seenPrices: Record<number, number>
    actorUserId: string
    byAdmin?: boolean
    submissionKey?: string | null
}): Promise<PlaceOrderResult & { round: number }> {
    const { userId, shopSaleId, boxId, items, seenPrices, actorUserId, byAdmin = false, submissionKey = null } = input
    const itemsKey = submissionItemsKey(items)
    const replay = async (db: Parameters<typeof findSubmission>[0]) => {
        if (!submissionKey) return null
        const r = await findSubmission(db, submissionKey, { userId, saleId: shopSaleId, itemsKey })
        if (!r) return null
        const sub = await db.orderSubmission.findUnique({ where: { key: submissionKey }, select: { order: { select: { round: true } } } })
        return { ...r, round: sub?.order.round ?? 1 }
    }

    const first = await replay(prisma)
    if (first) return first
    try {
        return await create()
    } catch (error) {
        const winner = submissionKey && isUniqueViolation(error) ? await replay(prisma) : null
        if (!winner) throw error
        return winner
    }

    async function create() {
        const sale = await prisma.sale.findFirst({ where: { id: shopSaleId, boxId, kind: 'SHOP' }, select: { box: { select: { shopId: true } } } })
        if (!sale) throw new OrderConflict('找不到此卡盒', 404)
        const skuIds = [...new Set(items.map((i) => i.skuId))]

        return prisma.$transaction(async (tx) => {
            const [player] = await tx.$queryRaw<{ status: string }[]>`
                SELECT m.status FROM users u
                JOIN shop_members m ON m.user_id = u.id AND m.shop_id = ${sale.box.shopId}
                WHERE u.id = ${userId}
                FOR SHARE`
            if (!player) throw new OrderConflict('找不到此會員', 404)
            if (player.status !== 'APPROVED') {
                throw new OrderConflict(byAdmin ? '這位會員不是已核准的狀態，無法代加' : '帳號目前無法購買，請重新整理')
            }

            const current = await lockSaleInBox(tx, shopSaleId, boxId)
            const previous = await replay(tx)
            if (previous) return previous
            const state = current ? shopState(current) : 'DRAFT'
            if (state !== 'OPEN' && !(byAdmin && state === 'STOPPED')) {
                throw new OrderConflict(state === 'STOPPED' ? '現貨已停止販售，請重新整理' : '現貨目前不開放購買，請重新整理')
            }

            const stock = await shopStock(tx, boxId, skuIds)
            const changed: string[] = []
            for (const { skuId, qty } of items) {
                const s = stock.get(skuId)
                if (!s) throw new OrderConflict('有品項已經不在這個卡盒（可能剛被移除），請重新整理後再選')
                if (!buyable(s)) throw new OrderConflict('有品項已經沒有現貨了，請重新整理')
                if (qty > s.qty) throw new OrderConflict(`有品項現貨只剩 ${s.qty} 張，請重新整理後再選`)
                if (seenPrices[skuId] !== s.price) changed.push(String(skuId))
            }
            if (changed.length > 0) {
                throw new ShopPriceChanged(`有 ${changed.length} 個品項的價格剛調整過，畫面已更新為新價格，請確認後再送出`)
            }

            // 還沒結帳、還沒交卡的那張就繼續加；否則開新的一張（同時送出的兩筆已被上面的鎖排成先後，不會開出兩張）
            const open = await tx.order.findFirst({
                where: { saleId: shopSaleId, userId, checkedOutAt: null, deliveredAt: null },
                orderBy: { round: 'desc' },
                select: { id: true, round: true },
            })
            const order =
                open ??
                (await (async () => {
                    const last = await tx.order.findFirst({ where: { saleId: shopSaleId, userId }, orderBy: { round: 'desc' }, select: { round: true } })
                    return tx.order.create({ data: { saleId: shopSaleId, userId, round: (last?.round ?? 0) + 1 }, select: { id: true, round: true } })
                })())

            const { ticketSeq } = await tx.sale.update({ where: { id: shopSaleId }, data: { ticketSeq: { increment: 1 } }, select: { ticketSeq: true } })
            const now = new Date()
            const result = await tx.orderCardTicket.createMany({
                data: items.flatMap(({ skuId, qty }) =>
                    Array.from({ length: qty }, () => ({
                        orderId: order.id,
                        skuId,
                        ticketNo: ticketSeq,
                        status: 'ACTIVE',
                        isAllocated: true,
                        allocatedAt: now,
                        orderedPrice: stock.get(skuId)!.price,
                    }))
                ),
            })
            await tx.auditLog.create({
                data: {
                    shopId: sale.box.shopId,
                    boxId,
                    saleId: shopSaleId,
                    actorUserId,
                    targetUserId: userId,
                    actionType: 'LEFTOVER_PURCHASE',
                    afterVal: {
                        shop: true,
                        round: order.round,
                        ticketNo: ticketSeq,
                        items: items.map((i) => ({ ...i, price: stock.get(i.skuId)!.price })),
                        byAdmin,
                        submissionKey,
                    },
                },
            })
            if (submissionKey) {
                await tx.orderSubmission.create({
                    data: { key: submissionKey, orderId: order.id, itemsKey, phase: 'LEFTOVER', ticketNo: ticketSeq, ticketCount: result.count, afterCheckout: false },
                })
            }
            return { phase: 'LEFTOVER' as const, ticketNo: ticketSeq, createdCount: result.count, afterCheckout: false, replayed: false, round: order.round }
        })
    }
}

// 群友畫面上看到的價格：{ 品項 id: 價格 }；格式不對回傳 null
export function parseSeenPrices(raw: unknown): Record<number, number> | null {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
    const result: Record<number, number> = {}
    for (const [k, v] of Object.entries(raw)) {
        const id = Number(k)
        if (!Number.isInteger(id) || !Number.isInteger(v) || (v as number) < 0) return null
        result[id] = v as number
    }
    return result
}
