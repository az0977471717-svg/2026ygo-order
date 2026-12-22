import 'server-only'

import type { prisma } from '@/lib/core/prisma'
import type { DeleteCard } from './rarity-rename'

// 批次改稀有度名稱（rarity-rename）與批次刪除稀有度（rarity-delete）共用：只讀勾選的卡

const MAX_IDS = 2000

// 勾選的卡 id：去重、只留整數；至少一張
export function parseCardIds(raw: unknown): { ids: number[] } | { error: string } {
    const ids = Array.isArray(raw) ? [...new Set<number>(raw.map(Number).filter((n) => Number.isInteger(n)))] : []
    if (ids.length === 0) return { error: '請先勾選要處理的卡' }
    if (ids.length > MAX_IDS) return { error: `一次最多 ${MAX_IDS} 張` }
    return { ids }
}

// 價格、開出張數、露天資料在販售品項上（目前一盒一次販售）：取有值的那一筆，給確認視窗列出會一起刪掉的設定
export async function loadRarityCards(tx: Pick<typeof prisma, 'card'>, boxId: number, cardIds: number[]): Promise<DeleteCard[]> {
    const cards = await tx.card.findMany({
        where: { boxId, id: { in: cardIds } },
        orderBy: { cardNumber: 'asc' },
        select: {
            id: true,
            cardNumber: true,
            skus: {
                select: {
                    id: true,
                    rarity: true,
                    rutenPrice: true,
                    rutenImageUrl: true,
                    onHandQty: true,
                    rutenListedQty: true,
                    rutenSoldQty: true,
                    saleItems: { select: { referencePrice: true, pulledQty: true } },
                    _count: { select: { tickets: true } },
                },
            },
        },
    })
    return cards.map((c) => ({
        id: c.id,
        cardNumber: c.cardNumber,
        skus: c.skus.map(({ _count, saleItems, rutenListedQty, rutenSoldQty, ...s }) => ({
            ...s,
            rutenLocked: rutenListedQty > 0 || rutenSoldQty > 0,
            referencePrice: saleItems.find((i) => i.referencePrice !== null)?.referencePrice ?? null,
            pulledQty: saleItems.find((i) => i.pulledQty !== null)?.pulledQty ?? null,
            tickets: _count.tickets,
        })),
    }))
}
