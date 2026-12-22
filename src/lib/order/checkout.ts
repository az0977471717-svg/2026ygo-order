import 'server-only'

import type { Prisma } from '@/generated/prisma/client'
import { getCurrentShopId } from '@/lib/core/shop'
import { loadSalePrices, withPrices } from '@/lib/sale/sale'
import { cardName } from '@/lib/box/display-name'
import { BoxConflict, lockBox } from '@/lib/core/box-lock'
import { groupIdsBy } from '@/lib/core/group-ids'
import { supplementChargeAmount } from '@/lib/order/adjustments'

export type CheckoutResult = { error: string; status: number; code?: string } | { total: number; supplement: boolean; qty: number; orderId: number }

// 結帳（群友自己按，或店長／助手在帳單頁代結帳；交易由呼叫端開）：確認配到的卡與金額，單價鎖在每張卡上（unit_price_snapshot）
// expectedTotal：畫面上看到的「這次要付」的金額；與重新計算的不同時拒絕，避免照舊價格確認
// 條件：配卡已公布、價格已定版、至少有一張待結帳的卡、待結帳的卡全部已定價、沒有審核中的退卡申請
// 兩種情況：
// - 第一次結帳：鎖定所有配到的卡，記在訂單的 checked_out_at / checkout_total
// - 補結帳（結帳後又買剩卡）：只鎖定還沒結帳的剩卡，另外記一筆補繳（order_adjustments，source = LEFTOVER_CHECKOUT），
//   原本的結帳時間與金額不變，由管理員在財務頁確認收款
// actorId：按下結帳的人（代結帳時是店長／助手，操作紀錄記 byAdmin）
export async function checkoutInTx(
    tx: Prisma.TransactionClient,
    sale: { id: number; boxId: number },
    userId: string,
    actorId: string,
    expectedTotal: number,
    byAdmin = false
): Promise<CheckoutResult> {
        // 鎖住卡盒：與改價、定版 / 解除定版、重新公布配卡依序執行，並以交易內的最新狀態重新檢查
        const current = await lockBox(tx, sale.id)
        if (!current?.allocatedAt) return { error: '尚未公布配卡結果，還不能結帳', status: 409 }
        if (!current.pricesLockedAt) return { error: '店長還沒定版價格，定版後才能結帳', status: 409 }

        const found = await tx.order.findUnique({
            where: { saleId_userId_round: { saleId: sale.id, userId, round: 1 } },
            include: {
                tickets: {
                    where: { status: 'ACTIVE', isAllocated: true },
                    include: { sku: { include: { card: true } } },
                },
            },
        })
        // 價格在販售品項上；鎖住販售後才讀，改價完成前不會用到舊價格
        const order = found && { ...found, tickets: withPrices(await loadSalePrices(tx, sale.id), found.tickets) }
        if (!order || order.tickets.length === 0) return { error: '沒有配到的卡，不需要結帳', status: 409 }
        const supplement = !!order.checkedOutAt
        // 代結帳只用在第一次結帳：已結帳過（之後買的剩卡）記成補收，到財務頁確認；不拿店長看到的金額去比剩卡金額
        if (byAdmin && supplement) return { error: '這位群友已經結帳過了；結帳後買的現貨請到財務頁確認補收', status: 409 }
        // 這次要結帳的卡：還沒鎖定單價的（第一次結帳是全部；補結帳是結帳後買的剩卡）
        const toLock = order.tickets.filter((t) => t.unitPriceSnapshot === null)
        if (toLock.length === 0) return { error: '已經結帳過了', status: 409 }
        if (order.tickets.some((t) => t.returnRequestedAt)) {
            return { error: '有退卡申請審核中，請等店長審核或撤回申請後再結帳', status: 409 }
        }
        const unpriced = toLock.filter((t) => t.sku.referencePrice === null)
        if (unpriced.length > 0) {
            const names = [...new Set(unpriced.map((t) => `${cardName(t.sku.card)}（${t.sku.rarity}）`))]
            return { error: `以下卡片尚未定價，請等店長定價後再結帳：${names.join('、')}`, status: 409 }
        }

        // 這次要付的金額：只算這次鎖定的卡，已結帳的卡不重複收
        const total = toLock.reduce((sum, t) => sum + (t.sku.referencePrice ?? 0), 0)
        if (total !== expectedTotal) {
            return {
                error: `價格已變動，目前金額為 $${total.toLocaleString('zh-TW')}，請確認後再結帳`,
                status: 409,
                code: 'PRICE_CHANGED',
            }
        }

        const now = new Date()
        if (!supplement) {
            // 條件更新：同時按兩次結帳時，只有一次會成功
            const updated = await tx.order.updateMany({
                where: { id: order.id, checkedOutAt: null },
                data: { checkedOutAt: now, checkoutTotal: total },
            })
            if (updated.count === 0) throw new BoxConflict('已經結帳過了')
        }

        // 依單價分組鎖定，品項很多時也只需要少數幾次查詢
        // 前面已確認 toLock 全部已定價
        const byPrice = groupIdsBy(toLock, (t) => t.sku.referencePrice as number, (t) => t.id)
        let locked = 0
        for (const [price, ids] of byPrice) {
            const r = await tx.orderCardTicket.updateMany({
                where: { id: { in: ids }, status: 'ACTIVE', isAllocated: true, unitPriceSnapshot: null },
                data: { unitPriceSnapshot: price },
            })
            locked += r.count
        }
        // 讀取後若配到的卡有變動（例如同時有遞補、同時按兩次補結帳），整筆結帳取消，請玩家重新確認
        const allocatedNow = await tx.orderCardTicket.count({
            where: { orderId: order.id, status: 'ACTIVE', isAllocated: true },
        })
        if (locked !== toLock.length || allocatedNow !== order.tickets.length) {
            throw new BoxConflict('配到的卡剛剛有變動，請重新整理後再結帳')
        }

        // 補結帳：另外記一筆補繳，原本的結帳金額不變
        // 金額 0（剩卡定價 $0）不記（lib/order/adjustments supplementChargeAmount）
        let adjustmentId: number | null = null
        const charge = supplementChargeAmount(supplement, total)
        if (charge !== null) {
            const adj = await tx.orderAdjustment.create({
                data: {
                    orderId: order.id,
                    amount: charge,
                    reason: `現貨加購補結帳（${toLock.length} 張）`,
                    source: 'LEFTOVER_CHECKOUT',
                    createdBy: actorId,
                },
                select: { id: true },
            })
            adjustmentId = adj.id
        }

        await tx.auditLog.create({
            data: {
                shopId: await getCurrentShopId(),
                boxId: sale.boxId,
                saleId: sale.id,
                actorUserId: actorId,
                targetUserId: userId,
                actionType: supplement ? 'ORDER_SUPPLEMENT_CHECKOUT' : 'ORDER_CHECKOUT',
                ticketIds: toLock.map((t) => t.id),
                afterVal: {
                    checkedOutAt: now,
                    total,
                    adjustmentId,
                    prices: Object.fromEntries(toLock.map((t) => [t.id, t.sku.referencePrice])),
                    ...(byAdmin && { byAdmin: true }),
                },
            },
        })
        return { total, supplement, qty: toLock.length, orderId: order.id }
}
