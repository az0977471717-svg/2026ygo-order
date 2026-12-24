import 'server-only'

import type { Prisma, PrismaClient } from '@/generated/prisma/client'
import { BoxConflict, lockBox } from '@/lib/core/box-lock'
import { activeBuyerWhere } from '@/lib/members/disabled-where'
import {
    BOX_PREORDER,
    allocateBoxes,
    boxPhase,
    groupUnitPrice,
    pickBackfill,
    planProxyReturn,
    planQtyChange,
    qtyError,
    type Tier,
} from './box-preorder-rules'
import { unitPricesFor } from './private'

// 整盒預購的資料庫操作（只在伺服器端使用）；規則在 box-preorder-rules（純函式）、機密在 private.ts
// 會改號碼牌、價格、結帳的操作都先鎖這次販售（lockBox），彼此依序執行
// 整盒預購不碰卡表與庫存：跟單卡預購、群內現貨是同一盒的不同販售，互不影響，所以只鎖自己這一列

type Db = PrismaClient | Prisma.TransactionClient

export const boxSaleSelect = {
    id: true,
    boxId: true,
    status: true,
    openAt: true,
    closeAt: true,
    allocatedAt: true,
    pricesLockedAt: true,
    boxPrice: true,
    boxArrivedQty: true,
    boxFinalPrice: true,
    boxMaxPerUser: true,
    ticketSeq: true,
    createdAt: true,
    boxTiers: { select: { minBoxes: true, unitPrice: true }, orderBy: { minBoxes: 'asc' } },
} as const satisfies Prisma.SaleSelect

export type BoxSale = Prisma.SaleGetPayload<{ select: typeof boxSaleSelect }>

export const tiersOf = (s: Pick<BoxSale, 'boxTiers'>): Tier[] => s.boxTiers.map((t) => ({ minBoxes: t.minBoxes, unitPrice: t.unitPrice }))

// 這盒的整盒預購（含卡盒）；沒有回傳 null
export async function findBoxPreorder(db: Db, shopId: string, code: string) {
    return db.sale.findFirst({
        where: { kind: BOX_PREORDER, box: { shopId, code } },
        select: { ...boxSaleSelect, box: { select: { id: true, code: true, name: true, mode: true, releaseDate: true } } },
    })
}

// 全團有效盒數：還有效的號碼牌，停用會員的不算
export async function groupTotal(db: Db, saleId: number, shopId: string) {
    return db.boxTicket.count({ where: { status: 'ACTIVE', order: { saleId, ...activeBuyerWhere(shopId) } } })
}

// 目前的每盒團購價：公布後用定版價，之前依全團盒數套階梯
export const currentGroupPrice = (s: Pick<BoxSale, 'boxFinalPrice' | 'boxPrice' | 'boxTiers'>, total: number) =>
    s.boxFinalPrice ?? groupUnitPrice(total, s.boxPrice ?? 0, tiersOf(s))

// 被店長代為退過盒的群友（不再遞補給他，免得剛退掉又補回來）
// 停用退回不算：重新核准後，他沒配到的號碼牌恢復排隊（停用期間 allTickets 標 disabled，pickBackfill 會跳過）
async function returnedUserIds(db: Db, saleId: number) {
    const rows = await db.boxTicket.findMany({
        where: { cancelKind: 'PROXY', isAllocated: true, order: { saleId } },
        select: { order: { select: { userId: true } } },
    })
    return new Set(rows.map((r) => r.order.userId))
}

async function syncBoxQty(db: Db, orderIds: number[]) {
    for (const id of [...new Set(orderIds)]) {
        const qty = await db.boxTicket.count({ where: { orderId: id, status: 'ACTIVE' } })
        await db.order.update({ where: { id }, data: { boxQty: qty } })
    }
}

// ---------- 群友：改喊盒數（喊單中才行） ----------

export async function setMyQty(tx: Prisma.TransactionClient, p: { saleId: number; shopId: string; userId: string; target: number }) {
    const [player] = await tx.$queryRaw<{ status: string }[]>`
        SELECT m.status FROM users u
        JOIN shop_members m ON m.user_id = u.id AND m.shop_id = ${p.shopId}
        WHERE u.id = ${p.userId}
        FOR SHARE`
    if (!player || player.status !== 'APPROVED') throw new BoxConflict('帳號目前無法喊盒，請重新整理')
    const locked = await lockBox(tx, p.saleId)
    if (!locked) throw new BoxConflict('找不到這個整盒預購')
    if (boxPhase(locked) !== 'OPEN') throw new BoxConflict('現在不是喊單時間，請重新整理')
    const sale = await tx.sale.findUniqueOrThrow({ where: { id: p.saleId }, select: { boxMaxPerUser: true, ticketSeq: true } })
    const err = qtyError(p.target, sale.boxMaxPerUser)
    if (err) throw new BoxConflict(err, 400)

    if (p.target === 0) {
        const existing = await tx.order.findUnique({ where: { saleId_userId_round: { saleId: p.saleId, userId: p.userId, round: 1 } }, select: { id: true } })
        if (!existing) return { orderId: null, before: 0, after: 0 }
    }
    const order = await tx.order.upsert({
        where: { saleId_userId_round: { saleId: p.saleId, userId: p.userId, round: 1 } },
        create: { saleId: p.saleId, userId: p.userId },
        update: {},
        select: { id: true, boxQty: true },
    })
    const active = await tx.boxTicket.findMany({ where: { orderId: order.id, status: 'ACTIVE' }, select: { id: true, ticketNo: true } })
    const plan = planQtyChange(active, p.target)
    const now = new Date()
    if (plan.add > 0) {
        const start = sale.ticketSeq + 1
        await tx.boxTicket.createMany({ data: Array.from({ length: plan.add }, (_, i) => ({ orderId: order.id, ticketNo: start + i })) })
        await tx.sale.update({ where: { id: p.saleId }, data: { ticketSeq: sale.ticketSeq + plan.add } })
    }
    if (plan.cancelIds.length > 0) {
        await tx.boxTicket.updateMany({ where: { id: { in: plan.cancelIds } }, data: { status: 'CANCELLED', cancelKind: 'SELF', cancelledAt: now } })
    }
    await tx.order.update({ where: { id: order.id }, data: { boxQty: p.target } })
    return { orderId: order.id, before: active.length, after: p.target }
}

// ---------- 管理員：截單叫貨、公布到貨 ----------

export async function closeOrdering(tx: Prisma.TransactionClient, saleId: number) {
    const locked = await lockBox(tx, saleId)
    if (!locked) throw new BoxConflict('找不到這個整盒預購')
    const phase = boxPhase(locked)
    if (phase !== 'OPEN' && phase !== 'SCHEDULED' && !(phase === 'ORDERED' && locked.status === 'OPEN')) {
        throw new BoxConflict('只有喊單中的整盒預購可以截單叫貨')
    }
    await tx.sale.update({ where: { id: saleId }, data: { status: 'ALLOCATING', ...(locked.closeAt && locked.closeAt <= new Date() ? {} : { closeAt: new Date() }) } })
}

// 公布到貨並定版：依號碼牌配 arrived 盒（停用者跳過），寫入實到盒數與最終團購價
export async function publishArrival(tx: Prisma.TransactionClient, p: { saleId: number; shopId: string; arrived: number; finalPrice: number }) {
    const locked = await lockBox(tx, p.saleId)
    if (!locked) throw new BoxConflict('找不到這個整盒預購')
    if (boxPhase(locked) !== 'ORDERED') throw new BoxConflict('截單叫貨後、還沒公布前才能公布到貨')
    const tickets = await allTickets(tx, p.saleId, p.shopId)
    const ids = allocateBoxes(tickets, p.arrived)
    const now = new Date()
    if (ids.length > 0) await tx.boxTicket.updateMany({ where: { id: { in: ids } }, data: { isAllocated: true, allocatedAt: now } })
    await tx.sale.update({
        where: { id: p.saleId },
        data: { status: 'ALLOCATING', allocatedAt: now, pricesLockedAt: now, boxArrivedQty: p.arrived, boxFinalPrice: p.finalPrice },
    })
    return { allocated: ids.length, waiting: tickets.filter((t) => !t.disabled).length - ids.length }
}

// 有效號碼牌（含停用者，標記 disabled）
export async function allTickets(db: Db, saleId: number, shopId: string) {
    const rows = await db.boxTicket.findMany({
        where: { status: 'ACTIVE', order: { saleId } },
        select: { id: true, ticketNo: true, isAllocated: true, order: { select: { userId: true, checkedOutAt: true, user: { select: { memberships: { where: { shopId }, select: { status: true } } } } } } },
    })
    return rows.map((r) => ({
        id: r.id,
        ticketNo: r.ticketNo,
        isAllocated: r.isAllocated,
        userId: r.order.userId,
        checkedOut: r.order.checkedOutAt !== null,
        disabled: r.order.user.memberships[0]?.status === 'DISABLED',
    }))
}

// 遞補 count 盒給排隊的號碼牌（公布後才會呼叫）；回傳補到的訂單 id
async function backfill(tx: Prisma.TransactionClient, saleId: number, shopId: string, count: number) {
    if (count <= 0) return []
    const tickets = await allTickets(tx, saleId, shopId)
    const excluded = await returnedUserIds(tx, saleId)
    for (const t of tickets) if (t.checkedOut) excluded.add(t.userId)
    const ids = pickBackfill(tickets.filter((t) => !t.isAllocated), count, excluded)
    if (ids.length > 0) await tx.boxTicket.updateMany({ where: { id: { in: ids } }, data: { isAllocated: true, allocatedAt: new Date() } })
    return [...new Set(tickets.filter((t) => ids.includes(t.id)).map((t) => t.userId))]
}

// ---------- 代為退盒（店長）、停用退回 ----------

export async function proxyReturn(
    tx: Prisma.TransactionClient,
    p: { saleId: number; shopId: string; orderId: number; count: number; reason: string; actorUserId: string; kind?: 'PROXY' | 'DISABLED' }
) {
    const locked = await lockBox(tx, p.saleId)
    if (!locked) throw new BoxConflict('找不到這個整盒預購')
    if (locked.status === 'ARCHIVED') throw new BoxConflict('已經結束的整盒預購不能退盒')
    const order = await tx.order.findFirst({
        where: { id: p.orderId, saleId: p.saleId },
        select: { id: true, userId: true, checkedOutAt: true, boxUnitPriceSnapshot: true, boxTickets: { where: { status: 'ACTIVE' }, select: { id: true, ticketNo: true, isAllocated: true } } },
    })
    if (!order) throw new BoxConflict('找不到這張訂單', 400)
    // 已結帳的只能退配到的盒子（沒配到的不在帳上，結帳時就不算；退了才會開退款、遞補）
    const candidates = order.checkedOutAt ? order.boxTickets.filter((t) => t.isAllocated) : order.boxTickets
    if (candidates.length === 0) throw new BoxConflict(order.checkedOutAt ? '這張訂單已結帳，沒有配到的盒子可以退' : '這張訂單沒有可以退的盒子', 400)
    if (p.count < 1 || p.count > candidates.length) throw new BoxConflict(`退盒數需為 1 ~ ${candidates.length}`, 400)
    const plan = planProxyReturn(candidates, p.count)
    const now = new Date()
    await tx.boxTicket.updateMany({ where: { id: { in: plan.cancelIds } }, data: { status: 'CANCELLED', cancelKind: p.kind ?? 'PROXY', cancelledAt: now } })
    let refund = 0
    if (order.checkedOutAt && plan.allocatedCount > 0) {
        refund = plan.allocatedCount * (order.boxUnitPriceSnapshot ?? 0)
        if (refund > 0) {
            await tx.orderAdjustment.create({
                data: { orderId: order.id, amount: -refund, reason: `代為退盒 ${plan.allocatedCount} 盒：${p.reason}`, createdBy: p.actorUserId },
            })
        }
    }
    const filled = locked.allocatedAt ? await backfill(tx, p.saleId, p.shopId, plan.allocatedCount) : []
    const touched = await tx.order.findMany({ where: { saleId: p.saleId, userId: { in: filled } }, select: { id: true } })
    await syncBoxQty(tx, [order.id, ...touched.map((o) => o.id)])
    return { cancelled: plan.cancelIds.length, allocatedReturned: plan.allocatedCount, refund, filledUsers: filled }
}

// 停用會員：還沒結束的整盒預購裡，公布後配到、還沒結帳的盒子退回並遞補（公布前的號碼牌保留，配盒時跳過）
export async function returnDisabledBoxes(tx: Prisma.TransactionClient, p: { shopId: string; userId: string; actorUserId: string }) {
    const orders = await tx.order.findMany({
        where: { userId: p.userId, checkedOutAt: null, sale: { kind: BOX_PREORDER, status: { not: 'ARCHIVED' }, allocatedAt: { not: null }, box: { shopId: p.shopId } }, boxTickets: { some: { status: 'ACTIVE', isAllocated: true } } },
        select: { id: true, saleId: true },
    })
    let returned = 0
    for (const o of orders) {
        // 只退配到的：沒配到的號碼牌保留（重新核准後恢復排隊）
        returned += await proxyReturnAllocated(tx, { saleId: o.saleId, shopId: p.shopId, orderId: o.id })
    }
    return returned
}

// 鎖住後才重新讀：等鎖期間可能剛被代為退盒、或群友剛結帳，用舊的號碼牌會重複遞補或退掉已結帳的盒子
async function proxyReturnAllocated(tx: Prisma.TransactionClient, p: { saleId: number; shopId: string; orderId: number }) {
    const locked = await lockBox(tx, p.saleId)
    if (!locked || locked.status === 'ARCHIVED' || !locked.allocatedAt) return 0
    const order = await tx.order.findFirst({
        where: { id: p.orderId, saleId: p.saleId },
        select: { checkedOutAt: true, boxTickets: { where: { status: 'ACTIVE', isAllocated: true }, select: { id: true } } },
    })
    if (!order || order.checkedOutAt || order.boxTickets.length === 0) return 0
    const r = await tx.boxTicket.updateMany({
        where: { id: { in: order.boxTickets.map((t) => t.id) }, status: 'ACTIVE' },
        data: { status: 'CANCELLED', cancelKind: 'DISABLED', cancelledAt: new Date() },
    })
    const filled = await backfill(tx, p.saleId, p.shopId, r.count)
    const touched = await tx.order.findMany({ where: { saleId: p.saleId, userId: { in: filled } }, select: { id: true } })
    await syncBoxQty(tx, [p.orderId, ...touched.map((o) => o.id)])
    return r.count
}

// ---------- 結帳 ----------

// 群友（或店長代）結帳：金額 = 配到盒數 × 有效單價；expectedTotal 跟伺服器算的不同回 409 PRICE_CHANGED
export async function checkoutBoxOrder(tx: Prisma.TransactionClient, p: { saleId: number; shopId: string; userId: string; expectedTotal: number }) {
    const locked = await lockBox(tx, p.saleId)
    if (!locked) throw new BoxConflict('找不到這個整盒預購')
    if (!locked.allocatedAt || !locked.pricesLockedAt) throw new BoxConflict('店長還沒公布到貨，公布後才能結帳')
    if (locked.status === 'ARCHIVED') throw new BoxConflict('這個整盒預購已經結束')
    const [member] = await tx.$queryRaw<{ status: string }[]>`SELECT status FROM shop_members WHERE shop_id = ${p.shopId} AND user_id = ${p.userId} FOR SHARE`
    if (member?.status === 'DISABLED') throw new BoxConflict('帳號已停用，不能結帳')
    const order = await tx.order.findUnique({
        where: { saleId_userId_round: { saleId: p.saleId, userId: p.userId, round: 1 } },
        select: { id: true, userId: true, checkedOutAt: true, boxTickets: { where: { status: 'ACTIVE', isAllocated: true }, select: { id: true } } },
    })
    if (!order || order.boxTickets.length === 0) throw new BoxConflict('沒有配到的盒子，不用結帳')
    if (order.checkedOutAt) throw new BoxConflict('已經結帳過了')
    const sale = await tx.sale.findUniqueOrThrow({ where: { id: p.saleId }, select: { boxFinalPrice: true } })
    const prices = await unitPricesFor(tx, { saleId: p.saleId, shopId: p.shopId, groupPrice: sale.boxFinalPrice ?? 0, orders: [order] })
    const unit = prices.get(order.id)!.price
    const qty = order.boxTickets.length
    const total = unit * qty
    if (total !== p.expectedTotal) return { error: '金額有變動，請重新整理確認後再結帳', code: 'PRICE_CHANGED' as const, status: 409 as const }
    await tx.order.update({ where: { id: order.id }, data: { checkedOutAt: new Date(), checkoutTotal: total, boxUnitPriceSnapshot: unit } })
    return { orderId: order.id, qty, unit, total }
}
