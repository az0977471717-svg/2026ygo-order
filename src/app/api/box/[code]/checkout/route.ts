import { getCurrentShopId, shopSaleWhere } from '@/lib/core/shop'
import { loadSalePrices, withPrices } from '@/lib/sale/sale'
import { NextResponse } from 'next/server'
import { prisma } from '@/lib/core/prisma'
import { cardName } from '@/lib/box/display-name'
import { getCurrentUser } from '@/lib/core/current-user'
import { BoxConflict, lockBox } from '@/lib/core/box-lock'
import { groupIdsBy } from '@/lib/core/group-ids'
import { serverErrorMessage } from '@/lib/core/api-error'
import { supplementChargeAmount } from '@/lib/order/adjustments'

type CheckoutResult = { error: string; status: number; code?: string } | { total: number; supplement: boolean; qty: number }

// 玩家結帳：確認配到的卡與金額，結帳後單價鎖在每張卡上（unit_price_snapshot），之後管理員改價不影響
// body: { expectedTotal: number }  玩家畫面上看到的「這次要付」的金額；與伺服器重新計算的不同時拒絕，避免照舊價格確認
// 條件：配卡已公布、價格已定版、至少有一張待結帳的卡、待結帳的卡全部已定價、沒有審核中的退卡申請
// 兩種情況：
// - 第一次結帳：鎖定所有配到的卡，記在訂單的 checked_out_at / checkout_total
// - 補結帳（結帳後又買剩卡）：只鎖定還沒結帳的剩卡，另外記一筆補繳（order_adjustments，source = LEFTOVER_CHECKOUT），
//   原本的結帳時間與金額不變，由管理員在財務頁確認收款
export async function POST(request: Request, { params }: { params: Promise<{ code: string }> }) {
    try {
        const user = await getCurrentUser()
        if (!user) {
            return NextResponse.json({ success: false, error: '請先登入' }, { status: 401 })
        }
        if (user.status !== 'APPROVED') {
            return NextResponse.json({ success: false, error: '帳號未通過審核，無法操作' }, { status: 403 })
        }

        const body = await request.json().catch(() => ({}))
        const expectedTotal = Number(body?.expectedTotal)
        if (!Number.isInteger(expectedTotal)) {
            return NextResponse.json({ success: false, error: '缺少確認金額' }, { status: 400 })
        }

        const { code } = await params
        // box：這盒的販售（目前一盒一次販售）；box.id = 販售 id、box.boxId = 卡盒 id
        const box = await prisma.sale.findFirst({ where: await shopSaleWhere(code) })
        if (!box) {
            return NextResponse.json({ success: false, error: '找不到此卡盒' }, { status: 404 })
        }
        if (!box.allocatedAt) {
            return NextResponse.json({ success: false, error: '尚未公布配卡結果，還不能結帳' }, { status: 409 })
        }
        // 價格定版後才能結帳，避免有人用改價前、有人用改價後的價格結帳
        if (!box.pricesLockedAt) {
            return NextResponse.json({ success: false, error: '店長還沒定版價格，定版後才能結帳' }, { status: 409 })
        }

        const result = await prisma.$transaction(async (tx): Promise<CheckoutResult> => {
            // 鎖住卡盒：與改價、定版 / 解除定版、重新公布配卡依序執行，並以交易內的最新狀態重新檢查
            const current = await lockBox(tx, box.id)
            if (!current?.allocatedAt) return { error: '尚未公布配卡結果，還不能結帳', status: 409 }
            if (!current.pricesLockedAt) return { error: '店長還沒定版價格，定版後才能結帳', status: 409 }

            const found = await tx.order.findUnique({
                where: { saleId_userId: { saleId: box.id, userId: user.id } },
                include: {
                    tickets: {
                        where: { status: 'ACTIVE', isAllocated: true },
                        include: { sku: { include: { card: true } } },
                    },
                },
            })
            // 價格在販售品項上；鎖住販售後才讀，改價完成前不會用到舊價格
            const order = found && { ...found, tickets: withPrices(await loadSalePrices(tx, box.id), found.tickets) }
            if (!order || order.tickets.length === 0) return { error: '沒有配到的卡，不需要結帳', status: 409 }
            const supplement = !!order.checkedOutAt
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
                        reason: `剩卡加購補結帳（${toLock.length} 張）`,
                        source: 'LEFTOVER_CHECKOUT',
                        createdBy: user.id,
                    },
                    select: { id: true },
                })
                adjustmentId = adj.id
            }

            await tx.auditLog.create({
                data: {
                    shopId: await getCurrentShopId(),
                    boxId: box.boxId,
                    saleId: box.id,
                    actorUserId: user.id,
                    targetUserId: user.id,
                    actionType: supplement ? 'ORDER_SUPPLEMENT_CHECKOUT' : 'ORDER_CHECKOUT',
                    ticketIds: toLock.map((t) => t.id),
                    afterVal: {
                        checkedOutAt: now,
                        total,
                        adjustmentId,
                        prices: Object.fromEntries(toLock.map((t) => [t.id, t.sku.referencePrice])),
                    },
                },
            })
            return { total, supplement, qty: toLock.length }
        })

        if ('error' in result) {
            return NextResponse.json(
                { success: false, error: result.error, code: result.code },
                { status: result.status }
            )
        }
        return NextResponse.json({
            success: true,
            message: result.supplement
                ? result.total === 0
                    ? `補結帳完成：${result.qty} 張剩卡，金額 $0，不用另外付款。`
                    : `補結帳完成：${result.qty} 張剩卡，金額 $${result.total.toLocaleString('zh-TW')}，付款後由店長確認。`
                : `結帳完成，金額 $${result.total.toLocaleString('zh-TW')}`,
        })
    } catch (error) {
        if (error instanceof BoxConflict) {
            return NextResponse.json({ success: false, error: error.message }, { status: error.status })
        }
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}
