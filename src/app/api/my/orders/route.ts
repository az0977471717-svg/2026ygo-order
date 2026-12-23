import { NextResponse } from 'next/server'
import { prisma } from '@/lib/core/prisma'
import { getCurrentUser } from '@/lib/core/current-user'
import { billTotals } from '@/lib/order/bill'
import { serverErrorMessage } from '@/lib/core/api-error'
import { loadPrices } from '@/lib/sale/sale'
import type { Prisma } from '@/generated/prisma/client'
import { loadMyBoxOrders } from '@/lib/box-preorder/player-view'

// 待結帳的卡：配到、還沒結帳鎖定單價
const UNPAID = { status: 'ACTIVE', isAllocated: true, unitPriceSnapshot: null } satisfies Prisma.OrderCardTicketWhereInput
// 群內現貨的一張訂單做完了：已結帳、店長確認收款、已交卡（群內現貨不封存，看這三件事歸檔）
const SHOP_DONE = { checkedOutAt: { not: null }, paidConfirmedAt: { not: null }, deliveredAt: { not: null } } satisfies Prisma.OrderWhereInput

// 我的訂單：目前玩家在各卡盒的訂單摘要（大廳、底部導覽紅點、我的訂單頁共用），依卡盒發售日新到舊
// - 預設（進行中）：還沒結束的盒子裡有有效卡、有待結帳的卡（含已結束的盒子）、或有未結清的退款 / 補繳
//   大廳每次進來都會打，只撈還沒結案的，開過很多盒也不會越來越慢
// - ?history=1（已結束）：盒子已結束、沒有待結帳也沒有未結清帳的訂單；我的訂單頁點開「已結束的卡盒」才載入
// 群內現貨一個群友可以有好幾張訂單（round），各自一列（kind = SHOP）：
// - 已結帳、店長確認收款、已交卡、沒有未結清的帳 → 已結束；其他都在進行中（群內現貨停止後沒結帳的照樣能結帳）
// 整盒預購另外放在 boxOrders（lib/box-preorder/player-view loadMyBoxOrders），orders 只有單卡預購與群內現貨
// - box 的時間欄位用這張訂單的下單時間填（買到即配到、價格已定），待結帳的判斷（lib/order/my-todo）跟預購共用
export async function GET(request: Request) {
    try {
        const user = await getCurrentUser()
        if (!user) {
            return NextResponse.json({ success: false, error: '請先登入' }, { status: 401 })
        }

        const history = new URL(request.url).searchParams.get('history') === '1'
        const scope: Prisma.OrderWhereInput = history
            ? {
                  OR: [
                      {
                          sale: { kind: { not: 'SHOP' }, status: 'ARCHIVED' },
                          tickets: { some: { status: 'ACTIVE' }, none: UNPAID },
                          adjustments: { none: { status: 'OPEN' } },
                      },
                      { sale: { kind: 'SHOP' }, ...SHOP_DONE, tickets: { some: { status: 'ACTIVE' } }, adjustments: { none: { status: 'OPEN' } } },
                  ],
              }
            : {
                  OR: [
                      { sale: { kind: { not: 'SHOP' }, status: { not: 'ARCHIVED' } }, tickets: { some: { status: 'ACTIVE' } } },
                      { sale: { kind: 'SHOP' }, tickets: { some: { status: 'ACTIVE' } }, NOT: SHOP_DONE },
                      { tickets: { some: UNPAID } },
                      // 卡已全部退回但還有未結清的退款 / 補收（不然群友看不到店長要退給他的錢）
                      { adjustments: { some: { status: 'OPEN' } } },
                  ],
              }

        const orders = await prisma.order.findMany({
            where: { userId: user.id, sale: { box: { shopId: user.shopId }, kind: { not: 'BOX_PREORDER' } }, AND: [scope] },
            // 只取畫面與算總額（billTotals）用到的欄位
            select: {
                id: true,
                saleId: true,
                round: true,
                checkedOutAt: true,
                paidConfirmedAt: true,
                deliveredAt: true,
                sale: {
                    select: {
                        kind: true,
                        status: true,
                        openAt: true,
                        closeAt: true,
                        allocatedAt: true,
                        leftoverClosedAt: true,
                        pricesLockedAt: true,
                        box: { select: { code: true, name: true, mode: true } },
                    },
                },
                adjustments: { where: { status: 'OPEN' }, select: { amount: true } },
                tickets: {
                    where: { status: 'ACTIVE' },
                    select: {
                        skuId: true,
                        ticketNo: true,
                        isAllocated: true,
                        unitPriceSnapshot: true,
                        orderedPrice: true,
                        returnRequestedAt: true,
                        createdAt: true,
                    },
                    orderBy: [{ ticketNo: 'asc' }, { id: 'asc' }],
                },
            },
            // 同一盒：預購在前、群內現貨依第幾張排
            orderBy: [{ sale: { box: { releaseDate: 'desc' } } }, { sale: { id: 'asc' } }, { round: 'asc' }],
        })
        // 價格在販售品項上：所有訂單的品項一次查完
        const priceOf = await loadPrices(
            prisma,
            orders.flatMap((o) => o.tickets.map((t) => ({ saleId: o.saleId, skuId: t.skuId })))
        )

        // 整盒預購：停用的會員看不到自己的單價（跟卡盒頁一樣只給已核准的）
        const boxOrders = user.status === 'APPROVED' ? await loadMyBoxOrders(user.shopId, user.id, history) : []

        return NextResponse.json({
            success: true,
            boxOrders,
            orders: orders.map((o) => {
                const isShop = o.sale.kind === 'SHOP'
                const published = isShop || !!o.sale.allocatedAt
                // 群內現貨：下單時間（第一張還有效的卡）當作這張訂單的開放、配卡、定版時間
                const placedAt = isShop ? (o.tickets.map((t) => t.createdAt).sort((a, b) => a.getTime() - b.getTime())[0] ?? null) : null
                // 列表只要總額：不查卡號、卡名（明細在 /api/my/orders/[code]）；群內現貨沒結帳的用下單價
                const bill = billTotals(
                    o.tickets.map((t) => ({ ...t, referencePrice: isShop ? t.orderedPrice : priceOf(o.saleId, t.skuId) })),
                    published
                )
                // 結帳後又買的剩卡（配到、還沒鎖定單價），要另外補結帳
                const supplementQty = o.checkedOutAt
                    ? o.tickets.filter((t) => t.isAllocated && t.unitPriceSnapshot === null).length
                    : 0
                return {
                    kind: isShop ? 'SHOP' : 'PREORDER',
                    orderId: o.id,
                    round: o.round,
                    placedAt,
                    paidConfirmedAt: o.paidConfirmedAt,
                    deliveredAt: o.deliveredAt,
                    box: isShop
                        ? {
                              code: o.sale.box.code,
                              name: o.sale.box.name,
                              itemMode: o.sale.box.mode === 'ITEM',
                              status: 'ALLOCATING',
                              openAt: placedAt,
                              closeAt: placedAt,
                              allocatedAt: placedAt,
                              leftoverClosedAt: null,
                              pricesLockedAt: placedAt,
                          }
                        : {
                              code: o.sale.box.code,
                              name: o.sale.box.name,
                              itemMode: o.sale.box.mode === 'ITEM',
                              status: o.sale.status,
                              openAt: o.sale.openAt,
                              closeAt: o.sale.closeAt,
                              allocatedAt: o.sale.allocatedAt,
                              leftoverClosedAt: o.sale.leftoverClosedAt,
                              pricesLockedAt: o.sale.pricesLockedAt,
                          },
                    // 未結清的退款（我們欠玩家）與補繳（玩家欠我們）
                    openRefund: o.adjustments.filter((a) => a.amount < 0).reduce((sum, a) => sum - a.amount, 0),
                    openCharge: o.adjustments.filter((a) => a.amount > 0).reduce((sum, a) => sum + a.amount, 0),
                    orderedQty: o.tickets.length,
                    allocatedQty: published ? o.tickets.filter((t) => t.isAllocated).length : null,
                    ticketNos: [...new Set(o.tickets.map((t) => t.ticketNo))],
                    pendingReturns: o.tickets.filter((t) => t.isAllocated && t.returnRequestedAt).length,
                    // 配到的卡總額（已結帳的卡用鎖定單價，含待補結帳的剩卡）
                    total: bill.total,
                    unpricedQty: bill.unpricedQty,
                    checkedOutAt: o.checkedOutAt,
                    supplementQty,
                }
            }),
        })
    } catch (error) {
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}
