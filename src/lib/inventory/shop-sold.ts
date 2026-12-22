import 'server-only'

import type { Prisma } from '@/generated/prisma/client'
import { prisma } from '@/lib/core/prisma'

// 群內現貨已賣：群內現貨販售（kind = SHOP）裡有效的明細張數，品項 → 張數（沒賣過的不列）
// 用明細算、不另外存：店長代為退卡（明細取消）就自動回到還能賣
// 一個品項只屬於一個卡盒、一盒最多一個群內現貨，所以只看品項就夠
// 交易裡要先鎖卡盒（lockBoxCatalog），讀到的張數才不會被同時進行的下單改掉
export async function shopSoldBySku(db: Prisma.TransactionClient | typeof prisma, skuIds: number[]) {
    if (skuIds.length === 0) return new Map<number, number>()
    const rows = await db.orderCardTicket.groupBy({
        by: ['skuId'],
        where: { skuId: { in: skuIds }, status: 'ACTIVE', order: { sale: { kind: 'SHOP' } } },
        _count: { _all: true },
    })
    return new Map(rows.map((r) => [r.skuId, r._count._all]))
}
