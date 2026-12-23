import 'server-only'

import type { Prisma } from '@/generated/prisma/client'
import { prisma } from '@/lib/core/prisma'
import { getLeftovers } from '@/lib/order/leftover'
import { available, groupBuyable, needsRutenAdjust, type Stock } from './inventory-math'
import { shopSoldBySku } from './shop-sold'

// 一份庫存：從資料庫讀出每個品項的張數，交給 inventory-math 計算（規則見那個檔案）
// 預購剩卡來自這盒的單卡預購（一盒最多一次）；周邊、沒開預購的盒沒有預購剩卡

export type InventoryPreorder = { id: number; status: string; allocatedAt: Date | null; pricesLockedAt: Date | null; leftoverClosedAt: Date | null }

export type InventoryItem = Stock & {
    skuId: number
    inPreorder: boolean // 有參加這次單卡預購（有販售品項）
    pending: boolean // 在還沒公布配卡的預購裡：不能導出露天
    leftoverUsable: boolean // 預購剩卡能賣（導出露天、記露天賣出、群內現貨；公布配卡、價格定版後）
    exportedAt: Date | null
}

// 這盒的庫存；skuIds 只讀這幾個品項（不給就是整盒）
// 交易裡呼叫前要先 lockBoxCatalog（鎖卡盒與它所有的販售），讀到的張數才不會被同時進行的下單、露天賣出改掉
export async function loadInventory(db: Prisma.TransactionClient | typeof prisma, boxId: number, skuIds?: number[]) {
    const [preorder, skus] = await Promise.all([
        db.sale.findFirst({
            where: { boxId, kind: 'PREORDER' },
            select: { id: true, status: true, allocatedAt: true, pricesLockedAt: true, leftoverClosedAt: true },
        }),
        db.cardSku.findMany({
            where: { card: { boxId }, ...(skuIds ? { id: { in: skuIds } } : {}) },
            select: { id: true, onHandQty: true, leftoverLostQty: true, rutenListedQty: true, rutenSoldQty: true, rutenExportedAt: true },
        }),
    ])
    const shop = await shopSoldBySku(db, skus.map((s) => s.id))
    // 預購剩卡要公布配卡後才算進目前剩餘：公布前填的開出張數還會變（配卡、遞補），不能先拿來賣
    const [leftovers, preorderSkus] = preorder
        ? await Promise.all([
              preorder.allocatedAt ? getLeftovers(db, preorder.id, skuIds) : Promise.resolve(new Map<number, number>()),
              db.saleItem.findMany({ where: { saleId: preorder.id, ...(skuIds ? { skuId: { in: skuIds } } : {}) }, select: { skuId: true } }),
          ])
        : [new Map<number, number>(), []]
    const inPreorder = new Set(preorderSkus.map((s) => s.skuId))
    // 預購結束（封存）後不再擋：剩下的庫存照樣可以導出露天
    const pending = !!preorder && preorder.status !== 'ARCHIVED' && !preorder.allocatedAt
    const leftoverUsable = !!preorder?.allocatedAt && !!preorder.pricesLockedAt
    const items = new Map<number, InventoryItem>()
    for (const s of skus) {
        const joined = inPreorder.has(s.id)
        items.set(s.id, {
            skuId: s.id,
            leftover: leftovers.get(s.id) ?? 0,
            onHand: s.onHandQty,
            lost: s.leftoverLostQty,
            sold: s.rutenSoldQty,
            shop: shop.get(s.id) ?? 0,
            listed: s.rutenListedQty,
            inPreorder: joined,
            pending: joined && pending,
            leftoverUsable: !joined || leftoverUsable,
            exportedAt: s.rutenExportedAt,
        })
    }
    return { preorder: preorder as InventoryPreorder | null, items }
}

// 預購剩卡還能賣的張數（後台剩卡清單、選品項用）：預購剩卡扣掉露天與群內現貨賣掉用掉的，也不超過目前剩餘
// 跟 getLeftovers 一樣回傳 品項 → 張數；交易裡要先鎖住這次販售（下單）或卡盒（庫存操作），兩邊依序執行才不會超賣
export async function sellableLeftovers(db: Prisma.TransactionClient | typeof prisma, saleId: number, skuIds?: number[]) {
    const leftovers = await getLeftovers(db, saleId, skuIds)
    if (leftovers.size === 0) return leftovers
    const [skus, shop] = await Promise.all([
        db.cardSku.findMany({ where: { id: { in: [...leftovers.keys()] } }, select: { id: true, onHandQty: true, leftoverLostQty: true, rutenListedQty: true, rutenSoldQty: true } }),
        shopSoldBySku(db, [...leftovers.keys()]),
    ])
    const result = new Map<number, number>()
    // 只放還有的品項（跟 getLeftovers 一樣）：0 張的品項不列
    for (const s of skus) {
        const qty = groupBuyable({ leftover: leftovers.get(s.id) ?? 0, onHand: s.onHandQty, lost: s.leftoverLostQty, sold: s.rutenSoldQty, shop: shop.get(s.id) ?? 0, listed: s.rutenListedQty })
        if (qty > 0) result.set(s.id, qty)
    }
    return result
}

// 給畫面用的數字（目前剩餘不顯示負數：停用會員重新核准等少見情況可能瞬間小於 0，調低開出張數的防呆仍看原始值）
// needsAdjust：目前剩餘比導出張數少，提醒去露天下修數量
export const inventoryView = (i: InventoryItem) => ({
    skuId: i.skuId,
    leftover: i.leftover,
    onHand: i.onHand,
    lost: i.lost,
    sold: i.sold,
    shop: i.shop,
    listed: i.listed,
    available: Math.max(0, available(i)),
    needsAdjust: needsRutenAdjust(i),
    inPreorder: i.inPreorder,
    pending: i.pending,
    leftoverUsable: i.leftoverUsable,
    exportedAt: i.exportedAt?.toISOString() ?? null,
})
