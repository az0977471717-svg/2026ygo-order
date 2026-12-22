import 'server-only'

import { prisma } from '@/lib/core/prisma'
import { userNameSelect } from '@/lib/core/shop'
import { memberDisplayName } from '@/lib/box/display-name'
import { daysSince, earliestPayable, staleCutoff } from '@/lib/order/overdue-rules'
import type { Prisma } from '@/generated/prisma/client'
import { loadPrices } from '@/lib/sale/sale'
import { activeBuyerWhere, disabledBuyerWhere } from '@/lib/members/disabled-where'

// 放太久沒處理的提醒（規則見 lib/order/overdue-rules）：後台首頁顯示筆數（countStale），財務頁列出名單（findStale）
// 「放太久」直接在資料庫篩選（staleCutoff 之前開始的），首頁只數筆數、不撈名單，資料再多也只查符合的那幾筆

// 配到、還沒結帳的卡
const UNPAID_TICKET = { status: 'ACTIVE', isAllocated: true, unitPriceSnapshot: null } satisfies Prisma.OrderCardTicketWhereInput

// 還沒結帳超過 7 天的訂單（一位群友在一盒）：
// 從「定版」與「配到」較晚的時間起算（overdue-rules 的 payableSince）；兩個都要在分界時間之前，
// 所以是「這盒定版在分界之前」而且「有一張待結帳的卡在分界之前配到」（舊資料沒有配到時間時用下單時間）
// 停用的會員不算（不能結帳，催了也沒用），另外列在財務頁「停用會員未結帳」（findDisabledUnpaid）
// 群內現貨：價格在下單時就定了，從下單（配到）的時間起算；一張現貨訂單一列
function staleOrderWhere(shopId: string, cutoff: Date): Prisma.OrderWhereInput {
    return {
        ...activeBuyerWhere(shopId),
        sale: { box: { shopId }, OR: [{ pricesLockedAt: { not: null, lte: cutoff } }, { kind: 'SHOP' }] },
        tickets: {
            some: {
                ...UNPAID_TICKET,
                OR: [{ allocatedAt: { lte: cutoff } }, { allocatedAt: null, createdAt: { lte: cutoff } }],
            },
        },
    }
}

// 開立超過 7 天還沒結清的退款 / 補收
function staleAdjustmentWhere(shopId: string, cutoff: Date): Prisma.OrderAdjustmentWhereInput {
    return { status: 'OPEN', createdAt: { lte: cutoff }, order: { sale: { box: { shopId } } } }
}

// 結帳超過 7 天，店長／助手還沒確認收款（系統不經手金流，只提醒去對帳）
function unconfirmedWhere(shopId: string, cutoff: Date): Prisma.OrderWhereInput {
    return { sale: { box: { shopId } }, checkedOutAt: { not: null, lte: cutoff }, paidConfirmedAt: null }
}

// 後台首頁的提醒：未結帳以去重後的「人數」計算（對齊財務頁），退款／補收以筆數計算
export async function countStale(shopId: string, now: Date = new Date()) {
    const cutoff = staleCutoff(now)
    const [unpaidUsers, adjustments, unconfirmed] = await Promise.all([
        prisma.order.findMany({ where: staleOrderWhere(shopId, cutoff), distinct: ['userId'], select: { userId: true } }),
        prisma.orderAdjustment.count({ where: staleAdjustmentWhere(shopId, cutoff) }),
        // 跟未結帳一樣以「人數」計算（同一位群友兩盒都沒確認收款算 1 位）
        prisma.order.findMany({ where: unconfirmedWhere(shopId, cutoff), distinct: ['userId'], select: { userId: true } }),
    ])
    return { unpaid: unpaidUsers.length, adjustments, unconfirmed: unconfirmed.length }
}

// 財務頁的名單
export async function findStale(shopId: string, now: Date = new Date()) {
    const cutoff = staleCutoff(now)
    const [orders, adjustments, unconfirmedOrders] = await Promise.all([
        prisma.order.findMany({
            where: staleOrderWhere(shopId, cutoff),
            select: {
                userId: true,
                saleId: true,
                round: true,
                checkedOutAt: true,
                user: { select: userNameSelect(shopId) },
                sale: { select: { kind: true, pricesLockedAt: true, box: { select: { code: true, name: true } } } },
                tickets: {
                    // 這盒所有待結帳的卡都列出（張數、金額要算全部，不只超過 7 天的那幾張）
                    where: UNPAID_TICKET,
                    select: { createdAt: true, allocatedAt: true, returnRequestedAt: true, skuId: true, orderedPrice: true },
                },
            },
        }),
        prisma.orderAdjustment.findMany({
            where: staleAdjustmentWhere(shopId, cutoff),
            orderBy: { createdAt: 'asc' },
            select: {
                id: true,
                amount: true,
                reason: true,
                createdAt: true,
                order: {
                    select: { userId: true, user: { select: userNameSelect(shopId) }, sale: { select: { box: { select: { code: true, name: true } } } } },
                },
            },
        }),
        prisma.order.findMany({
            where: unconfirmedWhere(shopId, cutoff),
            select: {
                userId: true,
                round: true,
                checkedOutAt: true,
                checkoutTotal: true,
                user: { select: userNameSelect(shopId) },
                sale: { select: { kind: true, box: { select: { code: true, name: true } } } },
            },
        }),
    ])

    const priceOf = await loadPrices(
        prisma,
        orders.filter((o) => o.sale.kind !== 'SHOP').flatMap((o) => o.tickets.map((t) => ({ saleId: o.saleId, skuId: t.skuId })))
    )
    const unpaid = orders
        .map((o) => {
            const shop = o.sale.kind === 'SHOP'
            const price = (t: { skuId: number; orderedPrice: number | null }) => (shop ? t.orderedPrice : priceOf(o.saleId, t.skuId))
            // 配到的時間：舊資料沒有記錄時用下單時間；群內現貨沒有定版，只看下單（配到）時間
            const since = earliestPayable(shop ? new Date(0) : o.sale.pricesLockedAt!, o.tickets.map((t) => t.allocatedAt ?? t.createdAt))
            return {
                userId: o.userId,
                userName: memberDisplayName(o.user),
                boxCode: o.sale.box.code,
                boxName: o.sale.box.name,
                shopRound: shop ? o.round : null, // 群內現貨第幾張訂單（預購是 null）
                qty: o.tickets.length,
                // 應付金額：照帳單的算法，還沒結帳的卡用定版價（只給後台看，群組提醒訊息不放金額）
                amount: o.tickets.reduce((sum, t) => sum + (price(t) ?? 0), 0),
                // 還沒定價的卡（例如定版後買、之後才定價的剩卡）不算進金額，畫面另外標示
                unpricedQty: o.tickets.filter((t) => price(t) === null).length,
                supplement: !shop && !!o.checkedOutAt, // 已結帳過，這些是之後買的現貨（補結帳）
                pendingReturn: o.tickets.some((t) => t.returnRequestedAt), // 有退卡申請審核中，審完才能結帳
                since,
                days: since ? daysSince(since, now) : 0,
            }
        })
        .sort((a, b) => b.days - a.days)

    const staleAdjustments = adjustments.map((a) => ({
        id: a.id,
        amount: a.amount,
        reason: a.reason,
        userId: a.order.userId,
        userName: memberDisplayName(a.order.user),
        boxCode: a.order.sale.box.code,
        boxName: a.order.sale.box.name,
        days: daysSince(a.createdAt, now),
    }))

    const unconfirmed = unconfirmedOrders
        .map((o) => ({
            userId: o.userId,
            userName: memberDisplayName(o.user),
            boxCode: o.sale.box.code,
            boxName: o.sale.box.name,
            shopRound: o.sale.kind === 'SHOP' ? o.round : null,
            amount: o.checkoutTotal ?? 0,
            days: daysSince(o.checkedOutAt!, now),
        }))
        .sort((a, b) => b.days - a.days)

    return { unpaid, adjustments: staleAdjustments, unconfirmed }
}

// 財務頁「停用會員未結帳」：停用的會員配到、還沒結帳的卡（不分天數）
// 還沒結束的盒子可以到退卡頁代為退卡；已結束的盒子卡無法重新分配，只是讓店長知道有這筆帳
export async function findDisabledUnpaid(shopId: string) {
    const orders = await prisma.order.findMany({
        where: { ...disabledBuyerWhere(shopId), sale: { box: { shopId } }, tickets: { some: UNPAID_TICKET } },
        orderBy: { saleId: 'asc' },
        select: {
            userId: true,
            saleId: true,
            round: true,
            user: { select: userNameSelect(shopId) },
            sale: { select: { kind: true, status: true, box: { select: { code: true, name: true } } } },
            tickets: { where: UNPAID_TICKET, select: { skuId: true, orderedPrice: true } },
        },
    })
    const priceOf = await loadPrices(
        prisma,
        orders.filter((o) => o.sale.kind !== 'SHOP').flatMap((o) => o.tickets.map((t) => ({ saleId: o.saleId, skuId: t.skuId })))
    )
    return orders.map((o) => ({
        userId: o.userId,
        userName: memberDisplayName(o.user),
        boxCode: o.sale.box.code,
        boxName: o.sale.box.name,
        archived: o.sale.status === 'ARCHIVED',
        shopRound: o.sale.kind === 'SHOP' ? o.round : null,
        qty: o.tickets.length,
        amount: o.tickets.reduce((sum, t) => sum + ((o.sale.kind === 'SHOP' ? t.orderedPrice : priceOf(o.saleId, t.skuId)) ?? 0), 0),
    }))
}