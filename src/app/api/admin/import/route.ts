import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireAdmin } from '@/lib/current-user'

// 匯入資料沒有列出 rarities 的卡，視為只有 N 版本
const DEFAULT_RARITY = 'N'

type ImportCard ={ cardNumber: string; name: string; imageUrl: string | null; rarities: Set<string> }

export async function POST(request: Request) {
    try {
        const auth = await requireAdmin()
        if ('error' in auth) return auth.error

        const body = await request.json()
        const { boxCode, cardsData } = body // cardsData 是包含 cardNumber, name, imageUrl, rarities 的陣列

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
            const rarities: string[] = Array.isArray(item.rarities)
                ? item.rarities.filter((r: unknown) => typeof r === 'string' && r.trim()).map((r: string) => r.trim())
                : []

            const existing = cardMap.get(cardNumber)
            if (existing) {
                existing.name = name
                if (imageUrl) existing.imageUrl = imageUrl
                rarities.forEach((r) => existing.rarities.add(r))
            } else {
                cardMap.set(cardNumber, { cardNumber, name, imageUrl, rarities: new Set(rarities) })
            }
        }

        const cards = [...cardMap.values()]
        if (cards.length === 0) {
            return NextResponse.json({ success: false, error: '沒有可匯入的資料（每筆都需要 cardNumber 與 name）' }, { status: 400 })
        }

        // 3. 批次寫入：不論幾張卡都只有 2 次資料庫查詢，避免逐筆查詢在遠端資料庫上逾時
        await prisma.$transaction(async (tx) => {
            // 一條 SQL 新增或更新所有卡片；imageUrl 沒提供時保留既有圖片
            const upserted = await tx.$queryRaw<{ id: number; card_number: string }[]>`
                INSERT INTO cards (box_id, card_number, name, image_url)
                SELECT ${box.id}, t.card_number, t.name, t.image_url
                FROM unnest(
                    ${cards.map((c) => c.cardNumber)}::text[],
                    ${cards.map((c) => c.name)}::text[],
                    ${cards.map((c) => c.imageUrl)}::text[]
                ) AS t(card_number, name, image_url)
                ON CONFLICT (box_id, card_number) DO UPDATE
                SET name = EXCLUDED.name,
                    image_url = COALESCE(EXCLUDED.image_url, cards.image_url)
                RETURNING id, card_number
            `

            // 依 (cardId, rarity) 唯一鍵略過已存在的 SKU；沒有指定稀有度的卡預設為 N 卡
            const cardIdByNumber = new Map(upserted.map((r) => [r.card_number, r.id]))
            const skuData = cards.flatMap((c) =>
                (c.rarities.size > 0 ? [...c.rarities] : [DEFAULT_RARITY]).map((rarity) => ({
                    cardId: cardIdByNumber.get(c.cardNumber)!,
                    rarity,
                }))
            )
            if (skuData.length > 0) {
                await tx.cardSku.createMany({ data: skuData, skipDuplicates: true })
            }
        })

        return NextResponse.json({
            success: true,
            message: `成功匯入/更新 ${cards.length} 筆卡片資料！` + (skippedCount ? `（略過 ${skippedCount} 筆缺少卡號或卡名的資料）` : ''),
        })
    } catch (error: any) {
        return NextResponse.json({ success: false, error: error.message }, { status: 500 })
    }
}
