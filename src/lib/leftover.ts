import type { Prisma, PrismaClient } from '@prisma/client'

// 剩卡：公布配卡後，開出張數比「已配到 + 還有機會遞補的排隊」多出來的張數
// 例：開出 5 張、配到 3 張、沒有人排隊 → 剩 2 張，開放玩家先搶先得（剩卡加購）
// 開出張數尚未填寫的品項不算剩卡
//
// 「還有機會遞補的排隊」與退卡遞補的規則（/api/admin/tickets/[id]/return）必須一致，否則退掉的卡會卡在中間
// （既沒人遞補、也進不了剩卡）。沒配到、還有效的明細，以下情況永遠不會遞補，不佔剩卡名額：
// - 已結帳的玩家：結帳後不參與遞補
// - 退過這張卡（同一個品項）的玩家：退了不再補回給自己
type Db = PrismaClient | Prisma.TransactionClient

// 每個品項「退過這張卡」的玩家（核准過的退卡）
export async function returnedUsersBySku(db: Db, boxId: number, skuIds: number[]): Promise<Map<number, Set<string>>> {
    const result = new Map<number, Set<string>>()
    if (skuIds.length === 0) return result
    const logs = await db.auditLog.findMany({
        where: { boxId, actionType: 'TICKET_RETURN_APPROVE', skuId: { in: skuIds }, targetUserId: { not: null } },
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

export async function getLeftovers(db: Db, boxId: number, skuIds?: number[]) {
    const skus = await db.cardSku.findMany({
        where: { card: { boxId }, pulledQty: { not: null }, ...(skuIds ? { id: { in: skuIds } } : {}) },
        select: { id: true, pulledQty: true },
    })
    const ids = skus.map((s) => s.id)
    const [tickets, returned] = await Promise.all([
        db.orderCardTicket.findMany({
            where: { status: 'ACTIVE', skuId: { in: ids } },
            select: { skuId: true, isAllocated: true, order: { select: { userId: true, checkedOutAt: true } } },
        }),
        returnedUsersBySku(db, boxId, ids),
    ])

    // 佔名額：已配到的，加上還有機會遞補的排隊
    const taken = new Map<number, number>()
    for (const t of tickets) {
        const waitingButNeverBackfilled =
            !t.isAllocated && (!!t.order.checkedOutAt || !!returned.get(t.skuId)?.has(t.order.userId))
        if (waitingButNeverBackfilled) continue
        taken.set(t.skuId, (taken.get(t.skuId) ?? 0) + 1)
    }

    const leftovers = new Map<number, number>()
    for (const s of skus) {
        const left = (s.pulledQty ?? 0) - (taken.get(s.id) ?? 0)
        if (left > 0) leftovers.set(s.id, left)
    }
    return leftovers
}
