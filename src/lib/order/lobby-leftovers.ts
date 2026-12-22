import 'server-only'

import { cacheLife, cacheTag, revalidateTag } from 'next/cache'
import { prisma } from '@/lib/core/prisma'
import { rarityRank } from '@/lib/box/rarity'
import { buyable, shopStock } from '@/lib/shop/shop-stock'

// 大廳「現貨」區卡盒的剩餘張數（群內現貨），快取 3 秒（/api/lobby/leftovers）
// - 開搶時幾十人同時進大廳，3 秒內共用同一份，不會每人都跑一次庫存計算（每盒約 6 次查詢）
// - 買現貨、退卡、改現貨價、庫存操作、公布 / 停止群內現貨等會改張數的操作主動清掉（revalidateLobbyLeftovers），多數情況立刻更新
// - 只影響大廳顯示；卡盒頁的張數與下單時的檢查仍即時查詢，不會超賣
// 回傳 { [卡盒代號]: { total, byRarity: [稀有度, 張數][] } }；稀有度依常見稀有度排序
// 只算群友現在買得到的：群內現貨開放中、公布時間已到（預約中的不算），有張數也有價格的品項（跟卡盒頁一致）

export const LOBBY_LEFTOVERS_TAG = 'lobby-leftovers'
export type LobbyLeftovers = Record<string, { total: number; byRarity: [string, number][] }>

export async function getLobbyLeftovers(shopId: string): Promise<LobbyLeftovers> {
    'use cache'
    cacheTag(LOBBY_LEFTOVERS_TAG)
    cacheLife({ stale: 30, revalidate: 3, expire: 3 })

    const sales = await prisma.sale.findMany({
        where: { box: { shopId }, kind: 'SHOP', status: 'OPEN', leftoverClosedAt: null, openAt: { lte: new Date() } },
        select: { boxId: true, box: { select: { code: true } } },
    })
    const result: LobbyLeftovers = {}
    await Promise.all(
        sales.map(async (s) => {
                const stock = await shopStock(prisma, s.boxId)
                const skuIds = [...stock].filter(([, st]) => buyable(st)).map(([id]) => id)
                if (skuIds.length === 0) {
                    result[s.box.code] = { total: 0, byRarity: [] }
                    return
                }
                const skus = await prisma.cardSku.findMany({ where: { id: { in: skuIds } }, select: { id: true, rarity: true } })
                const byRarity = new Map<string, number>()
                let total = 0
                for (const sku of skus) {
                    const n = stock.get(sku.id)?.qty ?? 0
                    total += n
                    byRarity.set(sku.rarity, (byRarity.get(sku.rarity) ?? 0) + n)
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
