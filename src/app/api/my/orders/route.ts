import { NextResponse } from 'next/server'
import { prisma } from '@/lib/core/prisma'
import { getCurrentUser } from '@/lib/core/current-user'
import { computeBill } from '@/lib/order/bill'
import { serverErrorMessage } from '@/lib/core/api-error'
import { loadPrices } from '@/lib/sale/sale'
import type { Prisma } from '@/generated/prisma/client'

// 待結帳的卡：配到、還沒結帳鎖定單價
const UNPAID = { status: 'ACTIVE', isAllocated: true, unitPriceSnapshot: null } satisfies Prisma.OrderCardTicketWhereInput

// 我的訂單：目前玩家在各卡盒的訂單摘要（大廳、底部導覽紅點、我的訂單頁共用），依卡盒發售日新到舊
// - 預設（進行中）：還沒結束的盒子裡有有效卡、有待結帳的卡（含已結束的盒子）、或有未結清的退款 / 補繳
//   大廳每次進來都會打，只撈還沒結案的，開過很多盒也不會越來越慢
// - ?history=1（已結束）：盒子已結束、沒有待結帳也沒有未結清帳的訂單；我的訂單頁點開「已結束的卡盒」才載入
export async function GET(request: Request) {
    try {
        const user = await getCurrentUser()
        if (!user) {
            return NextResponse.json({ success: false, error: '請先登入' }, { status: 401 })
        }

        const history = new URL(request.url).searchParams.get('history') === '1'
        const scope: Prisma.OrderWhereInput = history
            ? {
                  sale: { status: 'ARCHIVED' },
                  tickets: { some: { status: 'ACTIVE' }, none: UNPAID },
                  adjustments: { none: { status: 'OPEN' } },
              }
            : {
                  OR: [
                      { sale: { status: { not: 'ARCHIVED' } }, tickets: { some: { status: 'ACTIVE' } } },
                      { tickets: { some: UNPAID } },
                      // 卡已全部退回但還有未結清的退款 / 補收（不然群友看不到店長要退給他的錢）
                      { adjustments: { some: { status: 'OPEN' } } },
                  ],
              }

        const orders = await prisma.order.findMany({
            where: { userId: user.id, sale: { box: { shopId: user.shopId } }, AND: [scope] },
            // 只取畫面與算總額（computeBill）用到的欄位
            select: {
                saleId: true,
                checkedOutAt: true,
                sale: {
                    select: {
                        status: true,
                        openAt: true,
                        closeAt: true,
                        allocatedAt: true,
                        leftoverClosedAt: true,
                        pricesLockedAt: true,
                        box: { select: { code: true, name: true } },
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
                        returnRequestedAt: true,
                        sku: { select: { id: true, rarity: true, card: { select: { cardNumber: true, name: true, nameZh: true } } } },
                    },
                    orderBy: [{ ticketNo: 'asc' }, { id: 'asc' }],
                },
            },
            orderBy: { sale: { box: { releaseDate: 'desc' } } },
        })
        // 價格在販售品項上：所有訂單的品項一次查完
        const priceOf = await loadPrices(
            prisma,
            orders.flatMap((o) => o.tickets.map((t) => ({ saleId: o.saleId, skuId: t.skuId })))
        )

        return NextResponse.json({
            success: true,
            orders: orders.map((o) => {
                const published = !!o.sale.allocatedAt
                const tickets = o.tickets.map((t) => ({ ...t, sku: { ...t.sku, referencePrice: priceOf(o.saleId, t.skuId) } }))
                const bill = computeBill(tickets, published)
                // 結帳後又買的剩卡（配到、還沒鎖定單價），要另外補結帳
                const supplementQty = o.checkedOutAt
                    ? o.tickets.filter((t) => t.isAllocated && t.unitPriceSnapshot === null).length
                    : 0
                return {
                    box: {
                        code: o.sale.box.code,
                        name: o.sale.box.name,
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
