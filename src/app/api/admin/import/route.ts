import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireAdmin } from '@/lib/current-user'
import { revalidateBox } from '@/lib/catalog'
import { normalizeRarity } from '@/lib/card-import'

// 沒有列出 rarities 的卡會略過不匯入（N 是普卡，是實際的稀有度，不拿來當「沒寫」的預設值），並在結果列出
const SKIPPED_LIST_MAX = 20

const MAX_NAME = 100

// name：日文卡名；nameZh：中文卡名（選填）
type ImportCard = { cardNumber: string; name: string; nameZh: string | null; imageUrl: string | null; rarities: Set<string> }

export async function POST(request: Request) {
    try {
        const auth = await requireAdmin()
        if ('error' in auth) return auth.error

        const body = await request.json()
        const { boxCode, cardsData } = body // cardsData 是包含 cardNumber, name, nameZh?, imageUrl, rarities 的陣列

        if (!boxCode || !cardsData || !Array.isArray(cardsData)) {
            return NextResponse.json({ success: false, error: '資料格式錯誤或缺少盒代號' }, { status: 400 })
        }

        // 1. 確保卡盒存在
        const box = await prisma.box.findUnique({
            where: { code: boxCode },
        })

        if (!box) {
            return NextResponse.json({ success: false, error: '找不到指定的卡盒代號' }, { status: 404 })
        }

        // 2. 先在記憶體整理資料：驗證、去除空白、合併重複卡號（同一條 SQL 不能更新同一列兩次）
        const cardMap = new Map<string, ImportCard>()
        let skippedCount = 0
        for (const item of cardsData) {
            const cardNumber = typeof item?.cardNumber === 'string' ? item.cardNumber.trim() : ''
            const name = typeof item?.name === 'string' ? item.name.trim() : ''
            if (!cardNumber || !name) {
                skippedCount++
                continue
            }
            const imageUrl = typeof item.imageUrl === 'string' && item.imageUrl.trim() ? item.imageUrl.trim() : null
            const nameZhRaw = typeof item.nameZh === 'string' ? item.nameZh.trim() : ''
            const nameZh = nameZhRaw ? nameZhRaw.slice(0, MAX_NAME) : null
            // 稀有度統一成系統縮寫（例：Ultra → UR）；不認得的保留原文
            const rarities: string[] = Array.isArray(item.rarities)
                ? item.rarities
                      .filter((r: unknown) => typeof r === 'string' && r.trim())
                      .map((r: string) => normalizeRarity(r).rarity)
                : []

            const existing = cardMap.get(cardNumber)
            if (existing) {
                existing.name = name
                if (nameZh) existing.nameZh = nameZh
                if (imageUrl) existing.imageUrl = imageUrl
                rarities.forEach((r) => existing.rarities.add(r))
            } else {
                cardMap.set(cardNumber, { cardNumber, name, nameZh, imageUrl, rarities: new Set(rarities) })
            }
        }

        // 同卡號合併後仍沒有任何稀有度的卡：略過，結果裡列出來
        const noRarity = [...cardMap.values()].filter((c) => c.rarities.size === 0)
        const cards = [...cardMap.values()].filter((c) => c.rarities.size > 0)
        const noRarityText =
            noRarity.length === 0
                ? ''
                : `略過 ${noRarity.length} 張沒有稀有度的卡：` +
                  noRarity
                      .slice(0, SKIPPED_LIST_MAX)
                      .map((c) => `${c.cardNumber} ${c.name}`)
                      .join('、') +
                  (noRarity.length > SKIPPED_LIST_MAX ? '…' : '')
        if (cards.length === 0) {
            return NextResponse.json(
                {
                    success: false,
                    error: noRarityText
                        ? `沒有可匯入的資料。${noRarityText}`
                        : '沒有可匯入的資料（每筆都需要 cardNumber 與 name）',
                    skippedNoRarity: noRarity.map((c) => c.cardNumber),
                },
                { status: 400 }
            )
        }

        // 3. 批次寫入：不論幾張卡都只有 2 次資料庫查詢，避免逐筆查詢在遠端資料庫上逾時
        await prisma.$transaction(async (tx) => {
            // 一條 SQL 新增或更新所有卡片；中文名、卡圖沒提供時保留既有的（例如之前手動補的中文名）
            const upserted = await tx.$queryRaw<{ id: number; card_number: string }[]>`
                INSERT INTO cards (box_id, card_number, name, name_zh, image_url)
                SELECT ${box.id}, t.card_number, t.name, t.name_zh, t.image_url
                FROM unnest(
                    ${cards.map((c) => c.cardNumber)}::text[],
                    ${cards.map((c) => c.name)}::text[],
                    ${cards.map((c) => c.nameZh)}::text[],
                    ${cards.map((c) => c.imageUrl)}::text[]
                ) AS t(card_number, name, name_zh, image_url)
                ON CONFLICT (box_id, card_number) DO UPDATE
                SET name = EXCLUDED.name,
                    name_zh = COALESCE(EXCLUDED.name_zh, cards.name_zh),
                    image_url = COALESCE(EXCLUDED.image_url, cards.image_url)
                RETURNING id, card_number
            `

            // 依 (cardId, rarity) 唯一鍵略過已存在的 SKU（沒有稀有度的卡前面已經略過）
            const cardIdByNumber = new Map(upserted.map((r) => [r.card_number, r.id]))
            const skuData = cards.flatMap((c) =>
                [...c.rarities].map((rarity) => ({
                    cardId: cardIdByNumber.get(c.cardNumber)!,
                    rarity,
                }))
            )
            if (skuData.length > 0) {
                await tx.cardSku.createMany({ data: skuData, skipDuplicates: true })
            }
        })

        // 卡表變了，清除卡盒頁快取
        revalidateBox(box.code)
        return NextResponse.json({
            success: true,
            message:
                `成功匯入/更新 ${cards.length} 筆卡片資料！` +
                (skippedCount ? `\n略過 ${skippedCount} 筆缺少卡號或卡名的資料。` : '') +
                (noRarityText ? `\n${noRarityText}` : ''),
            skippedNoRarity: noRarity.map((c) => c.cardNumber),
        })
    } catch (error: any) {
        return NextResponse.json({ success: false, error: error.message }, { status: 500 })
    }
}
