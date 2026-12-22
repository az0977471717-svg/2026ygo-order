import 'server-only'

import type { Prisma } from '@/generated/prisma/client'
import type { prisma } from '@/lib/core/prisma'
import { loadInventory } from '@/lib/inventory/inventory'
import { sellLimit } from '@/lib/inventory/inventory-math'
import { shopPriceOf } from '@/lib/shop/shop-rules'

// 群內現貨每個品項現在能買幾張、多少錢（卡盒頁、大廳、下單共用）
// - 張數：目前剩餘（sellLimit，跟露天共用同一份，露天掛著不扣）；預購剩卡要價格定版後才算（群內現貨本來就要定版後才能開）
// - 價格：品項的現貨價，沒填沿用預購的群友價；兩個都沒有 = 不賣（price 為 null）
// 回傳整盒（或 skuIds 這幾個）每個品項；呼叫端自己挑 qty > 0 且有價格的
// 下單時在交易裡呼叫，要先 lockSaleInBox（鎖卡盒與所有販售），張數才不會被同時進行的下單、露天賣出改掉
export type ShopStock = { qty: number; price: number | null }

export async function shopStock(db: Prisma.TransactionClient | typeof prisma, boxId: number, skuIds?: number[]) {
    const { preorder, items } = await loadInventory(db, boxId, skuIds)
    const ids = [...items.keys()]
    const [skus, groupPrices] = await Promise.all([
        db.cardSku.findMany({ where: { id: { in: ids } }, select: { id: true, shopPrice: true } }),
        preorder
            ? db.saleItem.findMany({ where: { saleId: preorder.id, skuId: { in: ids } }, select: { skuId: true, referencePrice: true } })
            : Promise.resolve([]),
    ])
    const groupPrice = new Map(groupPrices.map((i) => [i.skuId, i.referencePrice]))
    const result = new Map<number, ShopStock>()
    for (const s of skus) {
        const inv = items.get(s.id)
        if (!inv) continue
        result.set(s.id, { qty: sellLimit(inv, inv.leftoverUsable), price: shopPriceOf(s.shopPrice, groupPrice.get(s.id) ?? null) })
    }
    return result
}

// 群友現在買得到的：有張數、有價格
export const buyable = (s: ShopStock | undefined): s is ShopStock & { price: number } => !!s && s.qty > 0 && s.price !== null
