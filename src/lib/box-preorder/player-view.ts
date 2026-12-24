import 'server-only'

import { prisma } from '@/lib/core/prisma'
import { BOX_PREORDER, boxPhase, nextTier, type BoxPhase, type Tier } from './box-preorder-rules'
import { boxSaleSelect, currentGroupPrice, groupTotal, tiersOf } from './box-preorder'
import { unitPricesFor } from './private'

// 群友看的整盒預購（GET /api/box/[code]/box-preorder、大廳、我的訂單）
// 隱私：只回全團合計與「我的」資料；單價在伺服器算好只給本人（myUnitPrice），不回別人的、也不回怎麼算的

export type PlayerBoxSale = {
    code: string
    name: string
    phase: BoxPhase
    openAt: string | null
    closeAt: string | null
    basePrice: number
    tiers: Tier[]
    maxPerUser: number | null
    total: number
    groupPrice: number
    finalPrice: number | null
    next: (Tier & { need: number }) | null
}

export type PlayerBoxMine = {
    qty: number
    allocated: number
    ticketNos: number[]
    unitPrice: number // 我的每盒價（結帳後是鎖定的價格）
    special: boolean // 跟團購價不同（畫面寫「你的每盒價」，不寫原因）
    total: number // 結帳金額；沒結帳是預估（公布後 = 配到 × 單價，之前 = 喊盒數 × 單價）
    checkedOutAt: string | null
    paidConfirmedAt: string | null
    deliveredAt: string | null
    refunded: number // 代為退盒開的退款（已結帳後退掉的）
}

// 群友看得到的整盒預購：準備中、已結束的不給看（已結束的看我的訂單）
// myPrice：我的每盒價（還沒喊也算，讓有專屬價的人喊之前就看到）；沒登入為 null
export async function loadPlayerBoxSale(
    shopId: string,
    code: string,
    userId: string | null
): Promise<{ sale: PlayerBoxSale; mine: PlayerBoxMine | null; myPrice: { unitPrice: number; special: boolean } | null; saleId: number } | null> {
    const row = await prisma.sale.findFirst({
        where: { kind: BOX_PREORDER, status: { notIn: ['DRAFT', 'ARCHIVED'] }, box: { shopId, code } },
        select: { ...boxSaleSelect, box: { select: { code: true, name: true } } },
    })
    if (!row) return null
    const total = await groupTotal(prisma, row.id, shopId)
    const groupPrice = currentGroupPrice(row, total)
    const sale: PlayerBoxSale = {
        code: row.box.code,
        name: row.box.name,
        phase: boxPhase(row),
        openAt: row.openAt?.toISOString() ?? null,
        closeAt: row.closeAt?.toISOString() ?? null,
        basePrice: row.boxPrice ?? 0,
        tiers: tiersOf(row),
        maxPerUser: row.boxMaxPerUser,
        total,
        groupPrice,
        finalPrice: row.boxFinalPrice,
        next: row.allocatedAt ? null : nextTier(total, row.boxPrice ?? 0, tiersOf(row)),
    }
    const mine = userId ? await loadMine(row.id, shopId, userId, groupPrice, row.allocatedAt !== null) : null
    let myPrice: { unitPrice: number; special: boolean } | null = mine ? { unitPrice: mine.unitPrice, special: mine.special } : null
    if (userId && !mine) {
        // 還沒有訂單：用不存在的訂單 id 算（沒有覆寫，只看會員專屬價）
        const p = (await unitPricesFor(prisma, { saleId: row.id, shopId, groupPrice, orders: [{ id: -1, userId }] })).get(-1)!
        myPrice = { unitPrice: p.price, special: p.special }
    }
    return { sale, mine, myPrice, saleId: row.id }
}

async function loadMine(saleId: number, shopId: string, userId: string, groupPrice: number, published: boolean): Promise<PlayerBoxMine | null> {
    const order = await prisma.order.findUnique({
        where: { saleId_userId_round: { saleId, userId, round: 1 } },
        select: {
            id: true,
            userId: true,
            checkedOutAt: true,
            checkoutTotal: true,
            boxUnitPriceSnapshot: true,
            paidConfirmedAt: true,
            deliveredAt: true,
            boxTickets: { where: { status: 'ACTIVE' }, orderBy: [{ ticketNo: 'asc' }, { id: 'asc' }], select: { ticketNo: true, isAllocated: true } },
            adjustments: { select: { amount: true } },
        },
    })
    if (!order) return null
    const price = (await unitPricesFor(prisma, { saleId, shopId, groupPrice, orders: [order] })).get(order.id)!
    const unit = order.boxUnitPriceSnapshot ?? price.price
    const allocated = order.boxTickets.filter((t) => t.isAllocated).length
    return {
        qty: order.boxTickets.length,
        allocated,
        ticketNos: order.boxTickets.map((t) => t.ticketNo),
        unitPrice: unit,
        special: unit !== groupPrice,
        total: order.checkoutTotal ?? (published ? allocated : order.boxTickets.length) * unit,
        checkedOutAt: order.checkedOutAt?.toISOString() ?? null,
        paidConfirmedAt: order.paidConfirmedAt?.toISOString() ?? null,
        deliveredAt: order.deliveredAt?.toISOString() ?? null,
        refunded: -order.adjustments.reduce((s, a) => s + Math.min(0, a.amount), 0),
    }
}

// 大廳的整盒預購（即時，不快取）：喊單中、已叫貨還沒公布的；全團盒數、目前每盒價、還差幾盒到下一階
export async function loadLobbyBoxSales(shopId: string, now = new Date()) {
    const rows = await prisma.sale.findMany({
        where: { kind: BOX_PREORDER, status: { in: ['OPEN', 'ALLOCATING'] }, allocatedAt: null, openAt: { lte: now }, box: { shopId } },
        orderBy: [{ closeAt: 'asc' }, { id: 'asc' }],
        select: { ...boxSaleSelect, box: { select: { code: true, name: true, coverImageUrl: true } } },
    })
    return Promise.all(
        rows.map(async (row) => {
            const total = await groupTotal(prisma, row.id, shopId)
            return {
                code: row.box.code,
                name: row.box.name,
                coverImageUrl: row.box.coverImageUrl,
                phase: boxPhase(row, now),
                closeAt: row.closeAt?.toISOString() ?? null,
                total,
                groupPrice: currentGroupPrice(row, total),
                next: nextTier(total, row.boxPrice ?? 0, tiersOf(row)),
                tiers: tiersOf(row),
                basePrice: row.boxPrice ?? 0,
            }
        })
    )
}
export type LobbyBoxSale = Awaited<ReturnType<typeof loadLobbyBoxSales>>[number]

// 我的訂單列表的整盒預購（GET /api/my/orders 的 boxOrders）
// - 進行中：還沒結束、還有有效號碼牌；或配到了還沒結帳；或有未結清的退款／補收
// - 已結束（history）：整盒預購已結束、沒有未結清的帳，而且喊過盒
export type MyBoxOrderRow = {
    code: string
    name: string
    phase: BoxPhase
    closeAt: string | null
    qty: number
    allocated: number
    ticketNos: number[]
    unitPrice: number
    total: number
    checkedOutAt: string | null
    paidConfirmedAt: string | null
    deliveredAt: string | null
    openRefund: number
    openCharge: number
    needsCheckout: boolean // 公布了、配到、還沒結帳
}

export async function loadMyBoxOrders(shopId: string, userId: string, history: boolean): Promise<MyBoxOrderRow[]> {
    const orders = await prisma.order.findMany({
        where: {
            userId,
            ...(history
                ? {
                      sale: { kind: BOX_PREORDER, status: 'ARCHIVED', box: { shopId } },
                      adjustments: { none: { status: 'OPEN' } },
                      // 叫貨前自己全取消的 0 盒空單不列：只留還有號碼牌（含沒配到的）或曾結帳過的
                      OR: [{ boxTickets: { some: { status: 'ACTIVE' } } }, { checkedOutAt: { not: null } }],
                  }
                : {
                      OR: [
                          { sale: { kind: BOX_PREORDER, status: { notIn: ['ARCHIVED', 'DRAFT'] }, box: { shopId } }, boxTickets: { some: { status: 'ACTIVE' } } },
                          { checkedOutAt: null, sale: { kind: BOX_PREORDER, status: { not: 'ARCHIVED' }, allocatedAt: { not: null }, box: { shopId } }, boxTickets: { some: { status: 'ACTIVE', isAllocated: true } } },
                          { sale: { kind: BOX_PREORDER, box: { shopId } }, adjustments: { some: { status: 'OPEN' } } },
                      ],
                  }),
        },
        orderBy: [{ sale: { box: { releaseDate: 'desc' } } }, { id: 'asc' }],
        select: {
            id: true,
            userId: true,
            saleId: true,
            checkedOutAt: true,
            checkoutTotal: true,
            boxUnitPriceSnapshot: true,
            paidConfirmedAt: true,
            deliveredAt: true,
            sale: { select: { ...boxSaleSelect, box: { select: { code: true, name: true } } } },
            boxTickets: { where: { status: 'ACTIVE' }, orderBy: [{ ticketNo: 'asc' }, { id: 'asc' }], select: { ticketNo: true, isAllocated: true } },
            adjustments: { where: { status: 'OPEN' }, select: { amount: true } },
        },
    })
    const rows: MyBoxOrderRow[] = []
    for (const o of orders) {
        const total = o.sale.boxFinalPrice === null ? await groupTotal(prisma, o.saleId, shopId) : 0
        const groupPrice = currentGroupPrice(o.sale, total)
        const price = (await unitPricesFor(prisma, { saleId: o.saleId, shopId, groupPrice, orders: [o] })).get(o.id)!
        const unit = o.boxUnitPriceSnapshot ?? price.price
        const published = o.sale.allocatedAt !== null
        const allocated = o.boxTickets.filter((t) => t.isAllocated).length
        rows.push({
            code: o.sale.box.code,
            name: o.sale.box.name,
            phase: boxPhase(o.sale),
            closeAt: o.sale.closeAt?.toISOString() ?? null,
            qty: o.boxTickets.length,
            allocated,
            ticketNos: o.boxTickets.map((t) => t.ticketNo),
            unitPrice: unit,
            total: o.checkoutTotal ?? (published ? allocated : o.boxTickets.length) * unit,
            checkedOutAt: o.checkedOutAt?.toISOString() ?? null,
            paidConfirmedAt: o.paidConfirmedAt?.toISOString() ?? null,
            deliveredAt: o.deliveredAt?.toISOString() ?? null,
            openRefund: o.adjustments.filter((a) => a.amount < 0).reduce((s, a) => s - a.amount, 0),
            openCharge: o.adjustments.filter((a) => a.amount > 0).reduce((s, a) => s + a.amount, 0),
            needsCheckout: published && o.sale.status !== 'ARCHIVED' && allocated > 0 && !o.checkedOutAt,
        })
    }
    return rows
}
