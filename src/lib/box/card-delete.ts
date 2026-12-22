import 'server-only'

import type { Prisma } from '@/generated/prisma/client'
import { lockBoxCatalog } from '@/lib/core/box-lock'
import { isItemDeleteLocked, isItemMode } from './category'

// 刪除卡片（單張刪除與批次刪除共用，只在伺服器端使用）
// 規則：卡的所有稀有度都沒有訂購紀錄（含已取消）才能刪除；有紀錄的略過，保留號碼牌紀錄
// 先鎖住卡盒和它所有的販售：下單會鎖販售並在交易內確認品項還在，檢查與刪除之間不會剛好有人訂到要刪的卡
// 品項的販售品項（價格、開出張數、露天照片）一起刪除
// 回傳刪除的卡（給操作紀錄用）與略過的卡；交易由呼叫端開，操作紀錄也由呼叫端寫
// imageUrls：刪掉的卡的卡圖與品項的露天照片，呼叫端在交易成功後用 deleteImagesAfterResponse 清掉 R2 上的檔案（外部網址會略過）

export type DeletedCard = { cardNumber: string; name: string; nameZh: string | null; imageUrl: string | null; rarities: string[] }

export async function deleteUnorderedCards(
    tx: Prisma.TransactionClient,
    boxId: number,
    cardIds: number[]
): Promise<{
    boxFound: boolean
    itemMode: boolean
    deleted: DeletedCard[]
    skipped: { cardNumber: string; orderedCount: number; rutenLocked: boolean }[]
    imageUrls: string[]
}> {
    if (!(await lockBoxCatalog(tx, boxId))) return { boxFound: false, itemMode: false, deleted: [], skipped: [], imageUrls: [] }
    const box = await tx.box.findUnique({ where: { id: boxId }, select: { mode: true } })
    const itemMode = isItemMode(box)

    const cards = await tx.card.findMany({
        where: { id: { in: cardIds }, boxId },
        select: {
            id: true,
            cardNumber: true,
            name: true,
            nameZh: true,
            imageUrl: true,
            skus: {
                select: {
                    rarity: true,
                    rutenImageUrl: true,
                    rutenListedQty: true,
                    rutenSoldQty: true,
                    // 鎖定判斷交給 isItemDeleteLocked 自動排除已結束（ARCHIVED）的上架；實卡照在品項上（rutenImageUrl）
                    saleItems: { select: { pulledQty: true, rutenExportedAt: true, sale: { select: { status: true } } } },
                    _count: { select: { tickets: true } },
                },
            },
        },
    })
    const orderedCount = (c: (typeof cards)[number]) => c.skus.reduce((sum, s) => sum + s._count.tickets, 0)
    // 上過露天（導出張數或露天已賣大於 0）的品項不能刪：露天上還有賣場、或要留賣出紀錄（卡盒與周邊都一樣）
    // 周邊另外沿用舊規則：進行中上架已導出才擋；只填了數量的照刪（sale_items 一起清掉）
    const rutenLocked = (c: (typeof cards)[number]) =>
        c.skus.some((s) => s.rutenListedQty > 0 || s.rutenSoldQty > 0) || (itemMode && c.skus.some((s) => isItemDeleteLocked(s.saleItems)))
    const isLocked = (c: (typeof cards)[number]) => orderedCount(c) > 0 || rutenLocked(c)

    const deletable = cards.filter((c) => !isLocked(c))
    const skipped = cards
        .filter((c) => isLocked(c))
        .map((c) => ({ cardNumber: c.cardNumber, orderedCount: orderedCount(c), rutenLocked: rutenLocked(c) }))

    if (deletable.length > 0) {
        const ids = deletable.map((c) => c.id)
        await tx.saleItem.deleteMany({ where: { sku: { cardId: { in: ids } } } })
        await tx.cardSku.deleteMany({ where: { cardId: { in: ids } } })
        await tx.card.deleteMany({ where: { id: { in: ids } } })
    }
    return {
        boxFound: true,
        itemMode,
        deleted: deletable.map((c) => ({
            cardNumber: c.cardNumber,
            name: c.name,
            nameZh: c.nameZh,
            imageUrl: c.imageUrl,
            rarities: c.skus.map((s) => s.rarity),
        })),
        skipped,
        imageUrls: deletable.flatMap((c) => [c.imageUrl, ...c.skus.map((s) => s.rutenImageUrl)].filter((u): u is string => !!u)),
    }
}
