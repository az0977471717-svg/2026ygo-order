import { NextResponse } from 'next/server'
import { prisma } from '@/lib/core/prisma'
import { requireStaff } from '@/lib/core/current-user'
import { serverErrorMessage } from '@/lib/core/api-error'
import { loadPrices } from '@/lib/sale/sale'
import { isAdmin } from '@/lib/core/roles'
import { currentGroupPrice, groupTotal, boxSaleSelect } from '@/lib/box-preorder/box-preorder'
import { unitPricesFor } from '@/lib/box-preorder/private'

// 財務總覽（各卡盒）
// - 已結帳：人數與結帳金額合計
// - 待結帳：配卡已公布、有配到但還沒結帳的卡（包含結帳後買的剩卡還沒補結帳）的人數與金額
//   金額依目前定價計算；還沒定版的卡盒是預估，未定價的卡另外算張數
// - 調整：退款（我們欠玩家）、補收（玩家欠我們），分未結清 / 已結清
// - 淨額 = 結帳金額 + 所有調整（退款為負）；全部結清後就是這盒實際收到的錢
// 群內現貨另外一列（kind = SHOP）：以訂單計（一個人可能有好幾張），待結帳金額用下單價，不用等定版
// 整盒預購（kind = BOX_PREORDER）只給管理員：金額含專屬價，助手看了總額能反推成本價，所以助手的回應整列不放
//   待結帳 = 公布到貨後配到、還沒結帳的訂單（配到盒數 × 有效單價）
export async function GET() {
    try {
        const auth = await requireStaff()
        if ('error' in auth) return auth.error

        const shopId = auth.user.shopId
        const admin = isAdmin(auth.user)
        const [allBoxes, checkout, unconfirmed, pending, adjustments] = await Promise.all([
            // 每次販售一列（目前一盒一次販售，畫面上仍是一盒一列）
            prisma.sale.findMany({
                where: { box: { shopId }, orders: { some: {} } },
                orderBy: [{ box: { releaseDate: 'desc' } }, { id: 'asc' }],
                select: { id: true, kind: true, status: true, openAt: true, allocatedAt: true, pricesLockedAt: true, box: { select: { code: true, name: true } } },
            }),
            prisma.order.groupBy({
                by: ['saleId'],
                where: { checkedOutAt: { not: null }, sale: { box: { shopId } } },
                _count: { _all: true },
                _sum: { checkoutTotal: true },
            }),
            prisma.order.groupBy({
                by: ['saleId'],
                where: { checkedOutAt: { not: null }, paidConfirmedAt: null, sale: { box: { shopId } } },
                _count: { _all: true },
                _sum: { checkoutTotal: true },
            }),
            prisma.orderCardTicket.findMany({
                where: {
                    status: 'ACTIVE',
                    isAllocated: true,
                    unitPriceSnapshot: null,
                    order: { sale: { box: { shopId }, OR: [{ allocatedAt: { not: null } }, { kind: 'SHOP' }] } },
                },
                select: { skuId: true, orderedPrice: true, order: { select: { id: true, saleId: true, userId: true, sale: { select: { kind: true } } } } },
            }),
            prisma.orderAdjustment.findMany({
                where: { order: { sale: { box: { shopId } } } },
                select: { amount: true, status: true, order: { select: { saleId: true } } },
            }),
        ])

        const boxes = admin ? allBoxes : allBoxes.filter((b) => b.kind !== 'BOX_PREORDER')
        // 整盒預購的待結帳（只有管理員）
        const boxPendingBy = new Map<number, { users: number; total: number }>()
        if (admin) {
            for (const b of allBoxes.filter((x) => x.kind === 'BOX_PREORDER' && x.allocatedAt)) {
                const sale = await prisma.sale.findUniqueOrThrow({ where: { id: b.id }, select: boxSaleSelect })
                const orders = await prisma.order.findMany({
                    where: { saleId: b.id, checkedOutAt: null, boxTickets: { some: { status: 'ACTIVE', isAllocated: true } } },
                    select: { id: true, userId: true, _count: { select: { boxTickets: { where: { status: 'ACTIVE', isAllocated: true } } } } },
                })
                const prices = await unitPricesFor(prisma, { saleId: b.id, shopId, groupPrice: currentGroupPrice(sale, sale.boxFinalPrice === null ? await groupTotal(prisma, b.id, shopId) : 0), orders })
                boxPendingBy.set(b.id, { users: orders.length, total: orders.reduce((s, o) => s + o._count.boxTickets * prices.get(o.id)!.price, 0) })
            }
        }
        // 待結帳的卡用目前的群友價（在販售品項上），一次查完
        const priceOf = await loadPrices(
            prisma,
            pending.filter((t) => t.order.sale.kind !== 'SHOP').map((t) => ({ saleId: t.order.saleId, skuId: t.skuId }))
        )
        const checkoutBy = new Map(checkout.map((c) => [c.saleId, c]))
        const unconfirmedBy = new Map(unconfirmed.map((u) => [u.saleId, u]))
        const pendingBy = new Map<number, { users: Set<string>; total: number; unpriced: number }>()
        for (const t of pending) {
            const e = pendingBy.get(t.order.saleId) ?? { users: new Set<string>(), total: 0, unpriced: 0 }
            const shop = t.order.sale.kind === 'SHOP'
            e.users.add(shop ? String(t.order.id) : t.order.userId)
            const price = shop ? t.orderedPrice : priceOf(t.order.saleId, t.skuId)
            if (price === null) e.unpriced++
            else e.total += price
            pendingBy.set(t.order.saleId, e)
        }
        const adjBy = new Map<number, { openRefund: number; openCharge: number; closedNet: number; openCount: number }>()
        for (const a of adjustments) {
            const e = adjBy.get(a.order.saleId) ?? { openRefund: 0, openCharge: 0, closedNet: 0, openCount: 0 }
            if (a.status === 'OPEN') {
                e.openCount++
                if (a.amount < 0) e.openRefund += -a.amount
                else e.openCharge += a.amount
            } else {
                e.closedNet += a.amount
            }
            adjBy.set(a.order.saleId, e)
        }

        return NextResponse.json({
            success: true,
            boxes: boxes.map((b) => {
                const c = checkoutBy.get(b.id)
                const u = unconfirmedBy.get(b.id)
                const a = adjBy.get(b.id) ?? { openRefund: 0, openCharge: 0, closedNet: 0, openCount: 0 }
                const checkedOutTotal = c?._sum.checkoutTotal ?? 0
                const unconfirmedCount = u?._count._all ?? 0
                const unconfirmedTotal = u?._sum.checkoutTotal ?? 0
                const shop = b.kind === 'SHOP'
                if (b.kind === 'BOX_PREORDER') {
                    const p = boxPendingBy.get(b.id) ?? { users: 0, total: 0 }
                    return {
                        code: b.box.code,
                        name: b.box.name,
                        kind: 'BOX_PREORDER',
                        status: b.status,
                        allocatedAt: b.allocatedAt,
                        pricesLockedAt: b.pricesLockedAt,
                        checkedOutCount: c?._count._all ?? 0,
                        checkedOutTotal,
                        unconfirmedCount,
                        unconfirmedTotal,
                        pendingCheckoutCount: p.users,
                        pendingCheckoutTotal: p.total,
                        pendingUnpricedQty: 0,
                        ...a,
                        net: checkedOutTotal + a.closedNet - a.openRefund + a.openCharge,
                    }
                }
                return {
                    code: b.box.code,
                    name: b.box.name,
                    kind: shop ? 'SHOP' : 'PREORDER',
                    status: b.status,
                    // 群內現貨：下單就是配到、價格是下單價，不用等公布與定版
                    allocatedAt: shop ? (b.openAt ?? b.allocatedAt) : b.allocatedAt,
                    pricesLockedAt: shop ? (b.openAt ?? b.pricesLockedAt) : b.pricesLockedAt,
                    checkedOutCount: c?._count._all ?? 0,
                    checkedOutTotal,
                    unconfirmedCount,
                    unconfirmedTotal,
                    pendingCheckoutCount: pendingBy.get(b.id)?.users.size ?? 0,
                    pendingCheckoutTotal: pendingBy.get(b.id)?.total ?? 0,
                    pendingUnpricedQty: pendingBy.get(b.id)?.unpriced ?? 0,
                    ...a,
                    net: checkedOutTotal + a.closedNet - a.openRefund + a.openCharge,
                }
            }),
        })
    } catch (error) {
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}
