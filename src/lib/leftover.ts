import type { Prisma, PrismaClient } from '@prisma/client'

// 剩卡：公布配卡後，開出張數比「已配到 + 還在排隊（未配到）」多出來的張數
// 例：開出 5 張、配到 3 張、沒有人排隊 → 剩 2 張，開放玩家先搶先得（剩卡加購）
// 開出張數尚未填寫的品項不算剩卡
type Db = PrismaClient | Prisma.TransactionClient

export async function getLeftovers(db: Db, boxId: number, skuIds?: number[]) {
    const skus = await db.cardSku.findMany({
        where: { card: { boxId }, pulledQty: { not: null }, ...(skuIds ? { id: { in: skuIds } } : {}) },
        select: { id: true, pulledQty: true },
    })
    const counts = await db.orderCardTicket.groupBy({
        by: ['skuId'],
        where: { status: 'ACTIVE', skuId: { in: skus.map((s) => s.id) } },
        _count: { _all: true },
    })
    const taken = new Map(counts.map((c) => [c.skuId, c._count._all]))

    const leftovers = new Map<number, number>()
    for (const s of skus) {
        const left = (s.pulledQty ?? 0) - (taken.get(s.id) ?? 0)
        if (left > 0) leftovers.set(s.id, left)
    }
    return leftovers
}
