import type { Prisma } from '@/generated/prisma/client'

// 露天價、實卡照一個品項一份，存在 card_skus（不分哪次販售）；sale_items 上留一份副本：
// - 露天價：只同步到這盒「還沒結束」的販售，結束後不再同步，已結束的露天上架看到的是當時的價格
// - 實卡照：同步到這個品項的每一次販售（照片跟著卡走；換照片會刪掉 R2 上的舊檔，歷史留舊網址會變成破圖）

export async function writeSkuRutenPrice(tx: Prisma.TransactionClient, boxId: number, skuIds: number[], rutenPrice: number | null) {
    if (skuIds.length === 0) return
    await tx.cardSku.updateMany({ where: { id: { in: skuIds } }, data: { rutenPrice } })
    await tx.saleItem.updateMany({ where: { skuId: { in: skuIds }, sale: { boxId, status: { not: 'ARCHIVED' } } }, data: { rutenPrice } })
}

// 只在照片還是 expected 那張時才換（兩台裝置同時換照片，後到的失敗）；換成功回傳 true
export async function writeSkuRutenImage(tx: Prisma.TransactionClient, skuId: number, expected: string | null, next: string | null) {
    const r = await tx.cardSku.updateMany({ where: { id: skuId, rutenImageUrl: expected }, data: { rutenImageUrl: next } })
    if (r.count === 0) return false
    await tx.saleItem.updateMany({ where: { skuId }, data: { rutenImageUrl: next } })
    return true
}

// 這次販售的露天價讀哪裡：已結束的露天上架讀 sale_items（當時的價格），其他讀 card_skus
export const readsHistory = (sale: { kind: string; status: string }) => sale.kind === 'STOCK' && sale.status === 'ARCHIVED'
