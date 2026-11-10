import { NextResponse } from 'next/server'
import { prisma } from '@/lib/core/prisma'
import { requireAdmin } from '@/lib/core/current-user'
import { serverErrorMessage } from '@/lib/core/api-error'

// 財務總覽（各卡盒）
// - 已結帳：人數與結帳金額合計
// - 待結帳：配卡已公布、有配到卡但還沒結帳的人數
// - 調整：退款（我們欠玩家）、補收（玩家欠我們），分未結清 / 已結清
// - 淨額 = 結帳金額 + 所有調整（退款為負）；全部結清後就是這盒實際收到的錢
export async function GET() {
    try {
        const auth = await requireAdmin()
        if ('error' in auth) return auth.error

        const shopId = auth.user.shopId
        const [boxes, checkout, pending, adjustments] = await Promise.all([
            prisma.box.findMany({
                where: { shopId, orders: { some: {} } },
                orderBy: { releaseDate: 'desc' },
                select: { id: true, code: true, name: true, status: true, allocatedAt: true, pricesLockedAt: true },
            }),
            prisma.order.groupBy({
                by: ['boxId'],
                where: { checkedOutAt: { not: null }, box: { shopId } },
                _count: { _all: true },
                _sum: { checkoutTotal: true },
            }),
            prisma.order.groupBy({
                by: ['boxId'],
                where: {
                    checkedOutAt: null,
                    box: { shopId, allocatedAt: { not: null } },
                    tickets: { some: { status: 'ACTIVE', isAllocated: true } },
                },
                _count: { _all: true },
            }),
            prisma.orderAdjustment.findMany({
                where: { order: { box: { shopId } } },
                select: { amount: true, status: true, order: { select: { boxId: true } } },
            }),
        ])

        const checkoutBy = new Map(checkout.map((c) => [c.boxId, c]))
        const pendingBy = new Map(pending.map((p) => [p.boxId, p._count._all]))
        const adjBy = new Map<number, { openRefund: number; openCharge: number; closedNet: number; openCount: number }>()
        for (const a of adjustments) {
            const e = adjBy.get(a.order.boxId) ?? { openRefund: 0, openCharge: 0, closedNet: 0, openCount: 0 }
            if (a.status === 'OPEN') {
                e.openCount++
                if (a.amount < 0) e.openRefund += -a.amount
                else e.openCharge += a.amount
            } else {
                e.closedNet += a.amount
            }
            adjBy.set(a.order.boxId, e)
        }

        return NextResponse.json({
            success: true,
            boxes: boxes.map((b) => {
                const c = checkoutBy.get(b.id)
                const a = adjBy.get(b.id) ?? { openRefund: 0, openCharge: 0, closedNet: 0, openCount: 0 }
                const checkedOutTotal = c?._sum.checkoutTotal ?? 0
                return {
                    code: b.code,
                    name: b.name,
                    status: b.status,
                    allocatedAt: b.allocatedAt,
                    pricesLockedAt: b.pricesLockedAt,
                    checkedOutCount: c?._count._all ?? 0,
                    checkedOutTotal,
                    pendingCheckoutCount: pendingBy.get(b.id) ?? 0,
                    ...a,
                    net: checkedOutTotal + a.closedNet - a.openRefund + a.openCharge,
                }
            }),
        })
    } catch (error: any) {
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}
