import 'server-only'

import type { Prisma } from '@/generated/prisma/client'
import { BoxConflict } from '@/lib/core/box-lock'
import { staleMessage } from '@/lib/core/stale-values'

// 儲存時發現有人剛改過（見 stale-values.ts）：route 的 catch 回 409，conflicts 帶那幾項目前的值
export type StaleConflict = { skuId: number; value: number | null }

export class StaleValueConflict extends BoxConflict {
    constructor(
        message: string,
        public conflicts: StaleConflict[]
    ) {
        super(message)
    }
}

export function staleConflict(
    stale: { skuId: number; expected?: number | null }[],
    current: Map<number, number | null>,
    label: (skuId: number) => string,
    show: (v: number | null) => string
): StaleValueConflict {
    return new StaleValueConflict(
        staleMessage(stale, current, label, show),
        stale.map((s) => ({ skuId: s.skuId, value: current.get(s.skuId) ?? null }))
    )
}

// 品項的顯示名稱（卡號 稀有度），訊息用
export async function skuLabels(tx: Prisma.TransactionClient, skuIds: number[]): Promise<(skuId: number) => string> {
    const rows = await tx.cardSku.findMany({ where: { id: { in: skuIds } }, select: { id: true, rarity: true, card: { select: { cardNumber: true } } } })
    const byId = new Map(rows.map((r) => [r.id, `${r.card.cardNumber} ${r.rarity}`]))
    return (skuId) => byId.get(skuId) ?? `#${skuId}`
}
