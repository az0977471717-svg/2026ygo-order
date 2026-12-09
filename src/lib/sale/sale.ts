import 'server-only'

import type { Prisma, PrismaClient } from '@/generated/prisma/client'

// 販售（sales）與販售品項（sale_items）共用（只在伺服器端使用）
// - 卡盒（boxes / cards / card_skus）是型錄：這套東西是什麼
// - 販售是怎麼賣：預購時間、狀態、號碼牌、定版；販售品項是每個品項的價格、開出張數、露天資料
// - 目前一個卡盒最多一次販售：選卡盒精靈最後一步建立（POST /api/admin/boxes/[code]/sales），網址仍用卡盒代碼（shopSaleWhere）
// - 販售品項：建立販售時只替要賣的品項建（開團沒勾的不建、群友看不到也訂不到；直接上露天全部建，張數 0 不上架）
//   之後卡表新增的品項，用 addSaleItemsForSkus 補到這個卡盒的每次販售（舊的沒勾品項不會因為重新匯入又被加回來）

type Db = PrismaClient | Prisma.TransactionClient

// 卡盒新增的品項 → 補到這個卡盒每次販售的販售品項（已經有的略過）
export async function addSaleItemsForSkus(db: Db, boxId: number, skuIds: number[]) {
    if (skuIds.length === 0) return
    const sales = await db.sale.findMany({ where: { boxId }, select: { id: true } })
    if (sales.length === 0) return
    await db.saleItem.createMany({
        data: sales.flatMap((s) => skuIds.map((skuId) => ({ saleId: s.id, skuId }))),
        skipDuplicates: true,
    })
}

// 依（販售, 品項）查群友價：號碼牌掛在品項上，價格在販售品項上，要用訂單的販售對過去
// pairs：要查的（販售 id, 品項 id）；回傳 (saleId, skuId) → 群友價（沒有定價或查不到為 null）
export async function loadPrices(db: Db, pairs: { saleId: number; skuId: number }[]) {
    const saleIds = [...new Set(pairs.map((p) => p.saleId))]
    const skuIds = [...new Set(pairs.map((p) => p.skuId))]
    const items =
        pairs.length === 0
            ? []
            : await db.saleItem.findMany({
                  where: { saleId: { in: saleIds }, skuId: { in: skuIds } },
                  select: { saleId: true, skuId: true, referencePrice: true },
              })
    const map = new Map(items.map((i) => [`${i.saleId}:${i.skuId}`, i.referencePrice]))
    return (saleId: number, skuId: number): number | null => map.get(`${saleId}:${skuId}`) ?? null
}

// 一次販售所有品項的群友價：品項 id → 價格（沒有定價為 null）；一次查完，不逐筆查
export async function loadSalePrices(db: Db, saleId: number) {
    const items = await db.saleItem.findMany({ where: { saleId }, select: { skuId: true, referencePrice: true } })
    const map = new Map(items.map((i) => [i.skuId, i.referencePrice]))
    return (skuId: number): number | null => map.get(skuId) ?? null
}

// 號碼牌的品項補上群友價（帳單計算 lib/order/bill 需要 sku.referencePrice）
// 查詢時 sku 不帶價格（價格在販售品項上），查完用 loadSalePrices 的結果補上
export function withPrices<T extends { sku: { id: number } }>(
    priceOf: (skuId: number) => number | null,
    tickets: T[]
): (T & { sku: T['sku'] & { referencePrice: number | null } })[] {
    return tickets.map((t) => ({ ...t, sku: { ...t.sku, referencePrice: priceOf(t.sku.id) } }))
}
