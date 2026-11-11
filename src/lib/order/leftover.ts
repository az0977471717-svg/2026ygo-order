import 'server-only'

import type { Prisma, PrismaClient } from '@/generated/prisma/client'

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
type Db = PrismaClient | Prisma.TransactionClient

// 每個品項「退過已配到的這張卡」的玩家（核准過的退卡，退的時候那張卡已配到；操作紀錄 beforeVal.isAllocated）
export async function returnedUsersBySku(db: Db, boxId: number, skuIds: number[]): Promise<Map<number, Set<string>>> {
    const result = new Map<number, Set<string>>()
    if (skuIds.length === 0) return result
    const logs = await db.auditLog.findMany({
        where: {
            boxId,
            actionType: 'TICKET_RETURN_APPROVE',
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

// 還在排隊的明細：沒配到、還有效、玩家還沒結帳（「退過這張卡」另外依品項排除）
function waitingWhere(boxId: number, skuId: number | { in: number[] }, excludedUserIds: string[] = []): Prisma.OrderCardTicketWhereInput {
    return {
        skuId,
        status: 'ACTIVE',
        isAllocated: false,
        order: { boxId, checkedOutAt: null, ...(excludedUserIds.length > 0 ? { userId: { notIn: excludedUserIds } } : {}) },
    }
}

// 可以遞補的號碼牌，依號碼牌順序最多 take 筆
// excluded：不遞補的玩家，一律包含 returnedUsersBySku 取得的「退過這張卡的玩家」（核准退卡時再加上退卡的本人）
export function backfillCandidates(db: Db, boxId: number, skuId: number, take: number, excluded: Iterable<string>) {
    return db.orderCardTicket.findMany({
        where: waitingWhere(boxId, skuId, [...excluded]),
        orderBy: [{ ticketNo: 'asc' }, { id: 'asc' }],
        take,
        select: { id: true, ticketNo: true, order: { select: { userId: true } } },
    })
}

// 公布配卡後開出張數增加（追加開盒、開盒配卡頁調高張數）：先依號碼牌補給還能遞補的排隊者，剩下的才變剩卡
// added：品項 → 這次增加的張數（呼叫前已更新開出張數）
// 每個品項最多補「增加的張數」位，也不超過「目前開出張數 − 已配到」：
// 公布後調低張數不會收回已配到的卡，可能已經配超過，這時不再多配
// 回傳每個品項補到的號碼牌
export async function fillAfterIncrease(tx: Prisma.TransactionClient, boxId: number, added: Map<number, number>) {
    const skuIds = [...added].filter(([, n]) => n > 0).map(([id]) => id)
    const promoted: { skuId: number; ticketIds: number[] }[] = []
    if (skuIds.length === 0) return promoted
    const [skus, allocated, returned] = await Promise.all([
        tx.cardSku.findMany({ where: { id: { in: skuIds } }, select: { id: true, pulledQty: true } }),
        tx.orderCardTicket.groupBy({
            by: ['skuId'],
            where: { skuId: { in: skuIds }, status: 'ACTIVE', isAllocated: true },
            _count: { _all: true },
        }),
        returnedUsersBySku(tx, boxId, skuIds),
    ])
    const pulled = new Map(skus.map((s) => [s.id, s.pulledQty ?? 0]))
    const allocatedCount = new Map(allocated.map((a) => [a.skuId, a._count._all]))
    const now = new Date()
    for (const skuId of skuIds) {
        const room = (pulled.get(skuId) ?? 0) - (allocatedCount.get(skuId) ?? 0)
        const take = Math.min(added.get(skuId) ?? 0, room)
        if (take <= 0) continue
        const waiting = await backfillCandidates(tx, boxId, skuId, take, returned.get(skuId) ?? [])
        if (waiting.length === 0) continue
        const ids = waiting.map((t) => t.id)
        // 記下配到的時間：分卡分組連結產生後才補到的卡，列在「後來加的」
        await tx.orderCardTicket.updateMany({ where: { id: { in: ids } }, data: { isAllocated: true, allocatedAt: now } })
        promoted.push({ skuId, ticketIds: ids })
    }
    return promoted
}

export async function getLeftovers(db: Db, boxId: number, skuIds?: number[]) {
    const skus = await db.cardSku.findMany({
        where: { card: { boxId }, pulledQty: { not: null }, ...(skuIds ? { id: { in: skuIds } } : {}) },
        select: { id: true, pulledQty: true },
    })
    const ids = skus.map((s) => s.id)
    if (ids.length === 0) return new Map<number, number>()
    const [allocated, waiting, returned] = await Promise.all([
        db.orderCardTicket.groupBy({
            by: ['skuId'],
            where: { skuId: { in: ids }, status: 'ACTIVE', isAllocated: true },
            _count: { _all: true },
        }),
        db.orderCardTicket.findMany({
            where: waitingWhere(boxId, { in: ids }),
            select: { skuId: true, order: { select: { userId: true } } },
        }),
        returnedUsersBySku(db, boxId, ids),
    ])

    // 佔名額：已配到的，加上還有機會遞補的排隊
    const taken = new Map<number, number>(allocated.map((a) => [a.skuId, a._count._all]))
    for (const t of waiting) {
        if (returned.get(t.skuId)?.has(t.order.userId)) continue
        taken.set(t.skuId, (taken.get(t.skuId) ?? 0) + 1)
    }

    const leftovers = new Map<number, number>()
    for (const s of skus) {
        const left = (s.pulledQty ?? 0) - (taken.get(s.id) ?? 0)
        if (left > 0) leftovers.set(s.id, left)
    }
    return leftovers
}
