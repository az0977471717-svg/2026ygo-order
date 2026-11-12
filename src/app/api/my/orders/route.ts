import { NextResponse } from 'next/server'
import { prisma } from '@/lib/core/prisma'
import { getCurrentUser } from '@/lib/core/current-user'
import { computeBill } from '@/lib/order/bill'
import { serverErrorMessage } from '@/lib/core/api-error'

// 我的訂單：目前玩家在各卡盒的訂單摘要（購物車列表用）
// 只列出還有有效卡（未取消）的訂單，依卡盒發售日新到舊
export async function GET() {
    try {
        const user = await getCurrentUser()
        if (!user) {
            return NextResponse.json({ success: false, error: '請先登入' }, { status: 401 })
        }

        const orders = await prisma.order.findMany({
            where: { userId: user.id, box: { shopId: user.shopId }, tickets: { some: { status: 'ACTIVE' } } },
            include: {
                box: true,
                adjustments: { where: { status: 'OPEN' }, select: { amount: true } },
                tickets: {
                    where: { status: 'ACTIVE' },
                    include: { sku: { include: { card: true } } },
                    orderBy: [{ ticketNo: 'asc' }, { id: 'asc' }],
                },
            },
            orderBy: { box: { releaseDate: 'desc' } },
        })

        return NextResponse.json({
            success: true,
            orders: orders.map((o) => {
                const published = !!o.box.allocatedAt
                const bill = computeBill(o.tickets, published)
                // 結帳後又買的剩卡（配到、還沒鎖定單價），要另外補結帳
                const supplementQty = o.checkedOutAt
                    ? o.tickets.filter((t) => t.isAllocated && t.unitPriceSnapshot === null).length
                    : 0
                return {
                    box: {
                        code: o.box.code,
                        name: o.box.name,
                        status: o.box.status,
                        openAt: o.box.openAt,
                        closeAt: o.box.closeAt,
                        allocatedAt: o.box.allocatedAt,
                        leftoverClosedAt: o.box.leftoverClosedAt,
                        pricesLockedAt: o.box.pricesLockedAt,
                    },
                    // 未結清的退款（我們欠玩家）與補繳（玩家欠我們）
                    openRefund: o.adjustments.filter((a) => a.amount < 0).reduce((sum, a) => sum - a.amount, 0),
                    openCharge: o.adjustments.filter((a) => a.amount > 0).reduce((sum, a) => sum + a.amount, 0),
                    orderedQty: o.tickets.length,
                    allocatedQty: published ? o.tickets.filter((t) => t.isAllocated).length : null,
                    ticketNos: [...new Set(o.tickets.map((t) => t.ticketNo))],
                    pendingReturns: o.tickets.filter((t) => t.returnRequestedAt).length,
                    // 配到的卡總額（已結帳的卡用鎖定單價，含待補結帳的剩卡）
                    total: bill.total,
                    unpricedQty: bill.unpricedQty,
                    checkedOutAt: o.checkedOutAt,
                    supplementQty,
                }
            }),
        })
    } catch (error: any) {
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}
