import { getCurrentShopId, shopSaleWhere, userNameSelect } from '@/lib/core/shop'
import { loadSalePrices, withPrices } from '@/lib/sale/sale'
import { NextResponse } from 'next/server'
import { prisma } from '@/lib/core/prisma'
import { requireStaff } from '@/lib/core/current-user'
import { computeBill } from '@/lib/order/bill'
import { memberDisplayName } from '@/lib/box/display-name'
import { serverErrorMessage } from '@/lib/core/api-error'

// 定價與費用頁「依玩家」（伺服器端算好，切到這個分頁才載入）
// - 預設：每位玩家一行摘要（張數、總額、未定價張數、結帳時間），不帶明細
// - ?user=<userId>：只回傳該玩家的費用明細（前台點開玩家時才載入）
// 計算方式與玩家前台相同（lib/order/bill.ts）：配卡公布前以所有有效卡預估，公布後只算配到的卡
export async function GET(request: Request, { params }: { params: Promise<{ code: string }> }) {
    try {
        const auth = await requireStaff()
        if ('error' in auth) return auth.error

        const { code } = await params
        // box：這盒的販售（目前一盒一次販售）
        const box = await prisma.sale.findFirst({ where: await shopSaleWhere(code), select: { id: true, allocatedAt: true } })
        if (!box) {
            return NextResponse.json({ success: false, error: '找不到此卡盒' }, { status: 404 })
        }
        const published = !!box.allocatedAt
        const sp = new URL(request.url).searchParams
        const onlyUser = sp.get('user')
        const includeEmpty = sp.get('includeEmpty') === '1'

        const shopId = await getCurrentShopId()
        const rawOrders = await prisma.order.findMany({
            where: {
                saleId: box.id,
                ...(!includeEmpty ? { tickets: { some: { status: 'ACTIVE' } } } : {}),
                ...(onlyUser ? { userId: onlyUser } : {}),
            },
            select: {
                userId: true,
                checkedOutAt: true,
                checkoutTotal: true,
                paidConfirmedAt: true,
                paidConfirmedBy: true,
                user: { select: userNameSelect(shopId) },
                tickets: {
                    where: { status: 'ACTIVE' },
                    select: {
                        isAllocated: true,
                        unitPriceSnapshot: true,
                        sku: {
                            select: {
                                id: true,
                                rarity: true,
                                card: { select: { cardNumber: true, name: true, nameZh: true } },
                            },
                        },
                    },
                },
            },
        })

        // 價格在販售品項上，查完補到號碼牌的品項（帳單算法不變）
        const priceOf = await loadSalePrices(prisma, box.id)
        const orders = rawOrders.map((o) => ({ ...o, tickets: withPrices(priceOf, o.tickets) }))
        if (onlyUser) {
            const order = orders[0]
            const bill = order ? computeBill(order.tickets, published) : null
            return NextResponse.json({ success: true, lines: bill?.lines ?? [] })
        }

        // 確認收款的人（店長／助手）顯示名稱
        const confirmerIds = [...new Set(orders.map((o) => o.paidConfirmedBy).filter((id): id is string => !!id))]
        const confirmers = confirmerIds.length
            ? await prisma.user.findMany({ where: { id: { in: confirmerIds } }, select: { id: true, ...userNameSelect(shopId) } })
            : []
        const confirmerName = new Map(confirmers.map((u) => [u.id, memberDisplayName(u)]))

        // 未結帳的排最前面，其次是剩卡待補結帳，最後是完全結清；同狀態依金額大到小
        const players = orders
            .map((o) => {
                const { totalQty, total, unpricedQty } = computeBill(o.tickets, published)
                const lockedTickets = o.checkedOutAt ? o.tickets.filter((t) => t.unitPriceSnapshot !== null) : []
                const supplementTickets = o.checkedOutAt ? o.tickets.filter((t) => t.isAllocated && t.unitPriceSnapshot === null) : []
                return {
                    userId: o.userId,
                    name: memberDisplayName(o.user),
                    checkedOutAt: o.checkedOutAt,
                    // 收款確認（只涵蓋第一次結帳的金額；補結帳記成補收，在財務頁確認）
                    checkoutTotal: o.checkoutTotal,
                    paidConfirmedAt: o.paidConfirmedAt,
                    paidConfirmedByName: o.paidConfirmedBy ? (confirmerName.get(o.paidConfirmedBy) ?? '已移除的成員') : null,
                    // 結帳後又買、還沒補結帳的剩卡張數與拆帳金額
                    supplementQty: supplementTickets.length,
                    lockedTotal: o.checkedOutAt ? computeBill(lockedTickets, published).total : 0,
                    supplementTotal: o.checkedOutAt ? computeBill(supplementTickets, published).total : 0,
                    totalQty,
                    total,
                    unpricedQty,
                }
            })
            .filter((p) => includeEmpty || p.totalQty > 0)
            .sort((a, b) => {
                const rank = (p: { checkedOutAt: Date | null; supplementQty: number }) =>
                    !p.checkedOutAt ? 0 : p.supplementQty > 0 ? 1 : 2
                return rank(a) - rank(b) || b.total - a.total || a.name.localeCompare(b.name)
            })

        return NextResponse.json({ success: true, published, players })
    } catch (error) {
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}
