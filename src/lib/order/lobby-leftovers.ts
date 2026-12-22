import 'server-only'

import { cacheLife, cacheTag, revalidateTag } from 'next/cache'
import { prisma } from '@/lib/core/prisma'
import { getBoxPhase } from '@/lib/box/box-status'
import { rarityRank } from '@/lib/box/rarity'
import { sellableLeftovers } from '@/lib/inventory/inventory'

// 大廳「剩卡加購」卡盒的剩餘張數，快取 3 秒（/api/lobby/leftovers）
// - 開搶時幾十人同時進大廳，3 秒內共用同一份，不會每人都跑一次剩卡計算（每盒約 5 次查詢）
// - 買剩卡、退卡、定價、公布配卡、關閉剩卡加購等會改剩卡數的操作主動清掉（revalidateLobbyLeftovers），多數情況立刻更新
// - 只影響大廳顯示；卡盒頁的剩卡數與下單時的檢查仍即時查詢，不會超賣
// 回傳 { [卡盒代號]: { total, byRarity: [稀有度, 張數][] } }；稀有度依卡表順序（卡號、品項）第一次出現的順序
// 只算群友現在買得到的：剩卡加購期間、群內沒停售；定版後還沒定價的剩卡不能買，不算進去（跟卡盒頁一致）

export const LOBBY_LEFTOVERS_TAG = 'lobby-leftovers'
export type LobbyLeftovers = Record<string, { total: number; byRarity: [string, number][] }>

export async function getLobbyLeftovers(shopId: string): Promise<LobbyLeftovers> {
    'use cache'
    cacheTag(LOBBY_LEFTOVERS_TAG)
    cacheLife({ stale: 30, revalidate: 3, expire: 3 })

    const sales = await prisma.sale.findMany({
        where: { box: { shopId }, kind: 'PREORDER', status: 'ALLOCATING', allocatedAt: { not: null }, leftoverClosedAt: null },
        select: { id: true, status: true, openAt: true, closeAt: true, allocatedAt: true, leftoverClosedAt: true, pricesLockedAt: true, box: { select: { code: true } } },
    })
    const result: LobbyLeftovers = {}
    await Promise.all(
        sales
            .filter((s) => getBoxPhase(s) === 'LEFTOVER')
            .map(async (s) => {
                const leftovers = await sellableLeftovers(prisma, s.id)
                const skuIds = [...leftovers].filter(([, n]) => n > 0).map(([id]) => id)
                if (skuIds.length === 0) {
                    result[s.box.code] = { total: 0, byRarity: [] }
                    return
                }
                const items = await prisma.saleItem.findMany({
                    where: { saleId: s.id, skuId: { in: skuIds }, ...(s.pricesLockedAt ? { referencePrice: { not: null } } : {}) },
                    select: { skuId: true, sku: { select: { rarity: true, card: { select: { cardNumber: true } } } } },
                })
                items.sort((a, b) => a.sku.card.cardNumber.localeCompare(b.sku.card.cardNumber) || a.skuId - b.skuId)
                const byRarity = new Map<string, number>()
                let total = 0
                for (const i of items) {
                    const n = leftovers.get(i.skuId) ?? 0
                    total += n
                    byRarity.set(i.sku.rarity, (byRarity.get(i.sku.rarity) ?? 0) + n)
                }
                result[s.box.code] = {
                    total,
                    byRarity: [...byRarity].sort((a, b) => rarityRank(a[0]) - rarityRank(b[0])),
                }
            })
    )
    return result
}

// 剩卡數變了：立刻清掉大廳的剩卡快取（下一個請求重算）
export function revalidateLobbyLeftovers() {
    revalidateTag(LOBBY_LEFTOVERS_TAG, { expire: 0 })
}
