import { NextResponse } from 'next/server'
import { prisma } from '@/lib/core/prisma'
import { getCurrentShopId } from '@/lib/core/shop'
import { getCurrentUser } from '@/lib/core/current-user'
import { serverErrorMessage } from '@/lib/core/api-error'
import { shopState } from '@/lib/shop/shop-rules'

// 我的訂單（單一卡盒）的群內現貨訂單：一個群友可以有好幾張（round），每張各自結帳
// - 每張回傳還有效的卡（依品項合併張數、單價：已結帳用結帳鎖定的單價，沒結帳用下單價）、金額、結帳 / 確認收款 / 交卡時間
// - 卡全部被退回、也沒有未結清帳的訂單不列
// - shopOpen：群內現貨現在開放中（卡盒頁買得到），畫面放「前往買現貨」
export async function GET(_request: Request, { params }: { params: Promise<{ code: string }> }) {
    try {
        const user = await getCurrentUser()
        if (!user) return NextResponse.json({ success: false, error: '請先登入' }, { status: 401 })

        const { code } = await params
        const sale = await prisma.sale.findFirst({
            where: { kind: 'SHOP', box: { shopId: await getCurrentShopId(), code } },
            select: { id: true, status: true, openAt: true, leftoverClosedAt: true },
        })
        if (!sale) return NextResponse.json({ success: true, shopOpen: false, orders: [] })

        const orders = await prisma.order.findMany({
            where: { saleId: sale.id, userId: user.id },
            orderBy: { round: 'asc' },
            select: {
                id: true,
                round: true,
                checkedOutAt: true,
                checkoutTotal: true,
                paidConfirmedAt: true,
                deliveredAt: true,
                adjustments: { orderBy: { createdAt: 'asc' }, select: { id: true, amount: true, reason: true, status: true } },
                tickets: {
                    where: { status: 'ACTIVE' },
                    orderBy: [{ ticketNo: 'asc' }, { id: 'asc' }],
                    select: {
                        skuId: true,
                        createdAt: true,
                        orderedPrice: true,
                        unitPriceSnapshot: true,
                        sku: { select: { rarity: true, card: { select: { cardNumber: true, name: true, nameZh: true } } } },
                    },
                },
            },
        })
        return NextResponse.json({
            success: true,
            shopOpen: shopState(sale) === 'OPEN',
            orders: orders
                .filter((o) => o.tickets.length > 0 || o.adjustments.some((a) => a.status === 'OPEN'))
                .map((o) => {
                    const lines = new Map<string, { skuId: number; cardNumber: string; name: string; nameZh: string | null; rarity: string; price: number; qty: number }>()
                    for (const t of o.tickets) {
                        const price = t.unitPriceSnapshot ?? t.orderedPrice ?? 0
                        const key = `${t.skuId}:${price}`
                        const line = lines.get(key) ?? { skuId: t.skuId, ...t.sku.card, rarity: t.sku.rarity, price, qty: 0 }
                        line.qty += 1
                        lines.set(key, line)
                    }
                    const items = [...lines.values()].sort((a, b) => a.cardNumber.localeCompare(b.cardNumber) || a.skuId - b.skuId)
                    return {
                        id: o.id,
                        round: o.round,
                        placedAt: o.tickets.map((t) => t.createdAt).sort((a, b) => a.getTime() - b.getTime())[0] ?? null,
                        checkedOutAt: o.checkedOutAt,
                        checkoutTotal: o.checkoutTotal,
                        paidConfirmedAt: o.paidConfirmedAt,
                        deliveredAt: o.deliveredAt,
                        adjustments: o.adjustments,
                        items,
                        qty: o.tickets.length,
                        total: items.reduce((sum, i) => sum + i.price * i.qty, 0),
                    }
                }),
        })
    } catch (error) {
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}
