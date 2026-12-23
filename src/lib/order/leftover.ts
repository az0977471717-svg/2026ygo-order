import 'server-only'

import type { Prisma, PrismaClient } from '@/generated/prisma/client'
import { activeBuyerInSaleWhere } from '@/lib/members/disabled-where'
import { leftoverQty, pickBackfill, queueRoom, remainingReleased, type ReleaseEvent } from '@/lib/order/leftover-math'
import { leftoverUsed } from '@/lib/inventory/inventory-math'
import { shopSoldBySku } from '@/lib/inventory/shop-sold'

// 剩卡：公布配卡後，開出張數比「已配到 + 還有機會遞補的排隊」多出來的張數
// 例：開出 5 張、配到 3 張、沒有人排隊 → 剩 2 張，開放玩家先搶先得（剩卡加購）
// 開出張數尚未填寫的品項不算剩卡
//
// 「還有機會遞補的排隊」的規則只寫在這個檔案，剩卡計算（getLeftovers）與遞補（backfillCandidates：
// 管理員核准退卡；fillAfterIncrease：公布後開出張數增加）共用，否則卡會卡在中間（既沒人遞補、也進不了剩卡）。
// 沒配到、還有效的明細，以下情況永遠不會遞補，不佔剩卡名額：
// - 已結帳的玩家：結帳後不參與遞補
// - 退過這張卡（同一個品項）、而且退的是已配到的卡的玩家：退了不再補回給自己
//   （配卡前退的只是「少訂幾張」，剩下的號碼牌照常排隊）
// 管理員代為退卡時選「不遞補，轉成剩卡」的卡，不留給排隊的人、直接算剩卡（計算見 lib/order/leftover-math）
type Db = PrismaClient | Prisma.TransactionClient

// 退回已配到的卡的操作：群友申請、管理員核准，或管理員代為退卡
export const RETURN_ACTIONS = ['TICKET_RETURN_APPROVE', 'TICKET_RETURN_BY_ADMIN']

// 每個品項「退過已配到的這張卡」的玩家（退的時候那張卡已配到；操作紀錄 beforeVal.isAllocated）
export async function returnedUsersBySku(db: Db, saleId: number, skuIds: number[]): Promise<Map<number, Set<string>>> {
    const result = new Map<number, Set<string>>()
    if (skuIds.length === 0) return result
    const logs = await db.auditLog.findMany({
        where: {
            saleId,
            actionType: { in: RETURN_ACTIONS },
            skuId: { in: skuIds },
            targetUserId: { not: null },
            beforeVal: { path: ['isAllocated'], equals: true },
        },
        select: { skuId: true, targetUserId: true },
    })
    for (const l of logs) {
        if (l.skuId === null || !l.targetUserId) continue
        const set = result.get(l.skuId) ?? new Set<string>()
        set.add(l.targetUserId)
        result.set(l.skuId, set)
    }
    return result
}

// 每個品項「管理員指定不遞補、還沒被買走」的張數：依操作紀錄先後重播（lib/order/leftover-math remainingReleased）
// 大部分卡盒沒有指定過，先查有沒有指定，沒有就不再讀其他紀錄
export async function releasedBySku(db: Db, saleId: number): Promise<Map<number, number>> {
    const releases = (
        await db.auditLog.findMany({
            where: {
                saleId,
                actionType: 'TICKET_RETURN_BY_ADMIN',
                beforeVal: { path: ['isAllocated'], equals: true },
                afterVal: { path: ['backfill'], equals: false },
            },
            select: { id: true, skuId: true, afterVal: true },
        })
    )
        // 超配時退掉的卡只是補回缺口，不是「指定不遞補、轉成剩卡」（lib/returns/return-review）；舊紀錄沒有這個欄位
        .filter((r) => !(r.afterVal && typeof r.afterVal === 'object' && 'overfilled' in r.afterVal && r.afterVal.overfilled === true))
    if (releases.length === 0) return new Map()
    const firstId = Math.min(...releases.map((r) => r.id))
    // 同一次販售的代退、買剩卡、公布配卡都先鎖販售才寫紀錄，依 id 排序就是發生的先後
    const others = await db.auditLog.findMany({
        where: { saleId, id: { gt: firstId }, actionType: { in: ['LEFTOVER_PURCHASE', 'ALLOCATION_PUBLISH', 'PULLED_QTY_DECREASE'] } },
        select: { id: true, actionType: true, skuId: true, beforeVal: true, afterVal: true },
    })
    // 調低開出張數：紀錄裡有調低前後的張數
    const pulledOf = (v: unknown) => {
        const n = v && typeof v === 'object' && 'pulledQty' in v ? Number((v as { pulledQty: unknown }).pulledQty) : 0
        return Number.isFinite(n) ? n : 0
    }
    const toEvent = (o: (typeof others)[number]): ReleaseEvent | null => {
        if (o.actionType === 'ALLOCATION_PUBLISH') return { kind: 'reset' }
        if (o.actionType === 'PULLED_QTY_DECREASE') {
            const qty = pulledOf(o.beforeVal) - pulledOf(o.afterVal)
            return o.skuId !== null && qty > 0 ? { kind: 'decrease', skuId: o.skuId, qty } : null
        }
        return { kind: 'sold', items: ((o.afterVal ?? {}) as { items?: { skuId: number; qty: number }[] }).items ?? [] }
    }
    const events: { id: number; event: ReleaseEvent }[] = [
        ...releases.filter((r) => r.skuId !== null).map((r) => ({ id: r.id, event: { kind: 'release', skuId: r.skuId! } as const })),
        ...others.flatMap((o) => {
            const event = toEvent(o)
            return event ? [{ id: o.id, event }] : []
        }),
    ]
    events.sort((a, b) => a.id - b.id)
    return remainingReleased(events.map((e) => e.event))
}

// 還在排隊的明細：沒配到、還有效、玩家還沒結帳、沒被停用（「退過這張卡」另外依品項排除）
function waitingWhere(saleId: number, skuId: number | { in: number[] }, excludedUserIds: string[] = []): Prisma.OrderCardTicketWhereInput {
    return {
        skuId,
        status: 'ACTIVE',
        isAllocated: false,
        order: {
            saleId,
            checkedOutAt: null,
            ...activeBuyerInSaleWhere(saleId),
            ...(excludedUserIds.length > 0 ? { userId: { notIn: excludedUserIds } } : {}),
        },
    }
}

// 可以遞補的號碼牌，依號碼牌順序最多 take 筆
// excluded：不遞補的玩家，一律包含 returnedUsersBySku 取得的「退過這張卡的玩家」（核准退卡時再加上退卡的本人）
export function backfillCandidates(db: Db, saleId: number, skuId: number, take: number, excluded: Iterable<string>) {
    return db.orderCardTicket.findMany({
        where: waitingWhere(saleId, skuId, [...excluded]),
        orderBy: [{ ticketNo: 'asc' }, { id: 'asc' }],
        take,
        select: { id: true, ticketNo: true, order: { select: { userId: true } } },
    })
}

// 公布配卡後開出張數增加（追加開盒、開盒配卡頁調高張數）：先依號碼牌補給還能遞補的排隊者，剩下的才變剩卡
// added：品項 → 這次增加的張數（呼叫前已更新開出張數）
// 每個品項最多補「增加的張數」位，也不超過「目前開出張數 − 已配到 − 指定不遞補」：
// 公布後調低張數不會收回已配到的卡，可能已經配超過，這時不再多配
// 回傳每個品項補到的號碼牌
export async function fillAfterIncrease(tx: Prisma.TransactionClient, saleId: number, added: Map<number, number>) {
    const skuIds = [...added].filter(([, n]) => n > 0).map(([id]) => id)
    const promoted: { skuId: number; ticketIds: number[] }[] = []
    if (skuIds.length === 0) return promoted
    const [skus, allocated, returned, released, stock, shop] = await Promise.all([
        tx.saleItem.findMany({ where: { saleId, skuId: { in: skuIds } }, select: { skuId: true, pulledQty: true } }),
        tx.orderCardTicket.groupBy({
            by: ['skuId'],
            where: { skuId: { in: skuIds }, status: 'ACTIVE', isAllocated: true, order: { saleId } },
            _count: { _all: true },
        }),
        returnedUsersBySku(tx, saleId, skuIds),
        releasedBySku(tx, saleId),
        tx.cardSku.findMany({ where: { id: { in: skuIds } }, select: { id: true, onHandQty: true, leftoverLostQty: true, rutenSoldQty: true } }),
        shopSoldBySku(tx, skuIds),
    ])
    const pulled = new Map(skus.map((s) => [s.skuId, s.pulledQty ?? 0]))
    // 露天已賣、群內現貨賣掉用掉的預購剩卡（先用手上現貨）
    const rutenUsed = new Map(stock.map((s) => [s.id, leftoverUsed({ leftover: 0, onHand: s.onHandQty, lost: s.leftoverLostQty, sold: s.rutenSoldQty, shop: shop.get(s.id) ?? 0, listed: 0 })]))
    const allocatedCount = new Map(allocated.map((a) => [a.skuId, a._count._all]))
    const take = new Map<number, number>()
    for (const skuId of skuIds) {
        const room = queueRoom({
            pulled: pulled.get(skuId) ?? 0,
            allocated: allocatedCount.get(skuId) ?? 0,
            released: released.get(skuId) ?? 0,
            rutenUsed: rutenUsed.get(skuId) ?? 0,
        })
        const n = Math.min(added.get(skuId) ?? 0, room)
        if (n > 0) take.set(skuId, n)
    }
    if (take.size === 0) return promoted

    // 一次撈出這些品項所有排隊的號碼牌，在程式裡依品項挑（lib/order/leftover-math pickBackfill），不逐品項查
    const waiting = await tx.orderCardTicket.findMany({
        where: waitingWhere(saleId, { in: [...take.keys()] }),
        orderBy: [{ ticketNo: 'asc' }, { id: 'asc' }],
        select: { id: true, skuId: true, ticketNo: true, order: { select: { userId: true } } },
    })
    promoted.push(
        ...pickBackfill(
            waiting.map((t) => ({ id: t.id, skuId: t.skuId, ticketNo: t.ticketNo, userId: t.order.userId })),
            take,
            returned,
        ),
    )
    const ids = promoted.flatMap((p) => p.ticketIds)
    if (ids.length > 0) {
        // 記下配到的時間：分卡分組連結產生後才補到的卡，列在「後來加的」
        await tx.orderCardTicket.updateMany({ where: { id: { in: ids } }, data: { isAllocated: true, allocatedAt: new Date() } })
    }
    return promoted
}

export async function getLeftovers(db: Db, saleId: number, skuIds?: number[]) {
    const skus = (
        await db.saleItem.findMany({
            where: { saleId, pulledQty: { not: null }, ...(skuIds ? { skuId: { in: skuIds } } : {}) },
            select: { skuId: true, pulledQty: true },
        })
    ).map((i) => ({ id: i.skuId, pulledQty: i.pulledQty }))
    const ids = skus.map((s) => s.id)
    if (ids.length === 0) return new Map<number, number>()
    const [allocated, waiting, returned, released] = await Promise.all([
        db.orderCardTicket.groupBy({
            by: ['skuId'],
            where: { skuId: { in: ids }, status: 'ACTIVE', isAllocated: true, order: { saleId } },
            _count: { _all: true },
        }),
        db.orderCardTicket.findMany({
            where: waitingWhere(saleId, { in: ids }),
            select: { skuId: true, order: { select: { userId: true } } },
        }),
        returnedUsersBySku(db, saleId, ids),
        releasedBySku(db, saleId),
    ])

    const allocatedCount = new Map<number, number>(allocated.map((a) => [a.skuId, a._count._all]))
    // 還有機會遞補的排隊人數
    const waitingCount = new Map<number, number>()
    for (const t of waiting) {
        if (returned.get(t.skuId)?.has(t.order.userId)) continue
        waitingCount.set(t.skuId, (waitingCount.get(t.skuId) ?? 0) + 1)
    }

    const leftovers = new Map<number, number>()
    for (const s of skus) {
        const left = leftoverQty({
            pulled: s.pulledQty ?? 0,
            allocated: allocatedCount.get(s.id) ?? 0,
            waiting: waitingCount.get(s.id) ?? 0,
            released: released.get(s.id) ?? 0,
        })
        if (left > 0) leftovers.set(s.id, left)
    }
    return leftovers
}
