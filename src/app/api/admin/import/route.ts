import { lockBoxCatalog } from '@/lib/core/box-lock'
import { blockIfBusy } from '@/lib/box/box-busy'
import { getCurrentShopId, shopBoxWhere } from '@/lib/core/shop'
import { NextResponse } from 'next/server'
import { prisma } from '@/lib/core/prisma'
import { requireAdmin } from '@/lib/core/current-user'
import { revalidateBox } from '@/lib/box/catalog'
import { matchExistingRarities, normalizeRarity } from '@/lib/box/card-import'
import { MAX_CARD_NUMBER, MAX_NAME, MAX_RARITIES, MAX_RARITY } from '@/lib/box/card-input'
import { serverErrorMessage } from '@/lib/core/api-error'
import { addSaleItemsForSkus } from '@/lib/sale/sale'
import { isItemMode } from '@/lib/box/category'

// 沒有列出 rarities 的卡會略過不匯入（N 是普卡，是實際的稀有度，不拿來當「沒寫」的預設值），並在結果列出
const SKIPPED_LIST_MAX = 20

// name：日文卡名；nameZh：中文卡名（選填）
type ImportCard = { cardNumber: string; name: string; nameZh: string | null; imageUrl: string | null; rarities: Set<string> }

// body: { boxCode, cardsData, zhMode? }
// - zhMode = 'exact'（匯入預覽送出）：中文名照送來的值寫入，空白 = 清除中文名
//   預覽已經帶出原本的中文名、讓管理員決定保留或覆蓋，所以送來的就是最後要的值
// - 沒有 zhMode（直接呼叫 API）：中文名空白時保留原本的
// - 稀有度：卡上已有同一種稀有度（寫法不同，例如 Secret 與 SER）時沿用既有品項，不另建
// - 寫入操作紀錄（CARD_IMPORT）：誰、何時匯入、影響哪些卡號、新增幾個品項，卡表被改時查得到來源
export async function POST(request: Request) {
    try {
        const auth = await requireAdmin()
        if ('error' in auth) return auth.error

        const body = await request.json()
        const { boxCode, cardsData } = body // cardsData 是包含 cardNumber, name, nameZh?, imageUrl, rarities 的陣列
        const exactZh = body?.zhMode === 'exact'

        if (!boxCode || !cardsData || !Array.isArray(cardsData)) {
            return NextResponse.json({ success: false, error: '資料格式錯誤或缺少盒代號' }, { status: 400 })
        }

        // 1. 確保卡盒存在
        const box = await prisma.box.findUnique({
            where: await shopBoxWhere(boxCode),
        })

        if (!box) {
            return NextResponse.json({ success: false, error: '找不到指定的卡盒代號' }, { status: 404 })
        }
        if (isItemMode(box)) {
            return NextResponse.json({ success: false, error: '周邊不支援匯入卡表，請直接在商品清單新增商品' }, { status: 400 })
        }
        const blocked = await blockIfBusy(auth.user.shopId, box.id, request)
        if (blocked) return blocked

        // 2. 先在記憶體整理資料：驗證、去除空白、合併重複卡號（同一條 SQL 不能更新同一列兩次）
        //    長度上限與後台單張編輯相同（lib/box/card-input），超過的列出來請管理員修改，不默默截斷
        const cardMap = new Map<string, ImportCard>()
        const tooLong: string[] = []
        let skippedCount = 0
        for (const item of cardsData) {
            const cardNumber = typeof item?.cardNumber === 'string' ? item.cardNumber.trim() : ''
            const name = typeof item?.name === 'string' ? item.name.trim() : ''
            if (!cardNumber || !name) {
                skippedCount++
                continue
            }
            // 卡圖網址只收 http(s)（與手動新增卡片 lib/box/card-input 相同）；其他格式當作沒有卡圖，不擋整份匯入
            const rawImage = typeof item.imageUrl === 'string' ? item.imageUrl.trim() : ''
            const imageUrl = /^https?:\/\/\S+$/.test(rawImage) ? rawImage : null
            const nameZh = (typeof item.nameZh === 'string' ? item.nameZh.trim() : '') || null
            // 稀有度統一成系統縮寫（例：Ultra → UR）；不認得的保留原文
            const rarities: string[] = Array.isArray(item.rarities)
                ? item.rarities
                      .filter((r: unknown) => typeof r === 'string' && r.trim())
                      .map((r: string) => normalizeRarity(r).rarity)
                : []
            if (
                cardNumber.length > MAX_CARD_NUMBER ||
                name.length > MAX_NAME ||
                (nameZh?.length ?? 0) > MAX_NAME ||
                rarities.some((r) => r.length > MAX_RARITY)
            ) {
                tooLong.push(cardNumber.slice(0, MAX_CARD_NUMBER))
                continue
            }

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
        const tooMany = [...cardMap.values()].filter((c) => c.rarities.size > MAX_RARITIES).map((c) => c.cardNumber)
        if (tooLong.length > 0 || tooMany.length > 0) {
            const list = (ids: string[]) => ids.slice(0, SKIPPED_LIST_MAX).join('、') + (ids.length > SKIPPED_LIST_MAX ? '…' : '')
            return NextResponse.json(
                {
                    success: false,
                    error: [
                        tooLong.length > 0 &&
                            `有 ${tooLong.length} 張卡的資料太長（卡號限 ${MAX_CARD_NUMBER} 字、卡名限 ${MAX_NAME} 字、稀有度限 ${MAX_RARITY} 字）：${list(tooLong)}`,
                        tooMany.length > 0 && `有 ${tooMany.length} 張卡的稀有度超過 ${MAX_RARITIES} 種：${list(tooMany)}`,
                    ]
                        .filter(Boolean)
                        .join('\n'),
                },
                { status: 400 }
            )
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

        // 3. 批次寫入：卡片與品項各一次批次查詢，加上操作紀錄，避免逐筆查詢在遠端資料庫上逾時
        const shopId = await getCurrentShopId()
        await prisma.$transaction(async (tx) => {
            // 改型錄前先鎖卡盒和它的販售（與開賣、下單同一套順序：先卡盒再販售），避免並發時新品項漏建販售品項
            await lockBoxCatalog(tx, box.id)
            // 一條 SQL 新增或更新所有卡片；卡圖沒提供時保留既有的
            // 中文名：exactZh 時照送來的值寫入（可清除），否則沒提供時保留既有的（例如之前手動補的中文名）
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
                    name_zh = CASE WHEN ${exactZh}::boolean THEN EXCLUDED.name_zh ELSE COALESCE(EXCLUDED.name_zh, cards.name_zh) END,
                    image_url = COALESCE(EXCLUDED.image_url, cards.image_url)
                RETURNING id, card_number
            `

            // 既有品項：同一種稀有度換了寫法（例：之前匯入的 Secret，這次是 SER）時沿用既有的，不另建品項
            const cardIdByNumber = new Map(upserted.map((r) => [r.card_number, r.id]))
            const existingSkus = await tx.cardSku.findMany({
                where: { cardId: { in: upserted.map((r) => r.id) } },
                select: { cardId: true, rarity: true },
            })
            const raritiesByCard = new Map<number, string[]>()
            for (const s of existingSkus) raritiesByCard.set(s.cardId, [...(raritiesByCard.get(s.cardId) ?? []), s.rarity])

            // 依 (cardId, rarity) 唯一鍵略過已存在的 SKU（沒有稀有度的卡前面已經略過）
            const skuData = cards.flatMap((c) => {
                const cardId = cardIdByNumber.get(c.cardNumber)!
                const existing = raritiesByCard.get(cardId) ?? []
                return matchExistingRarities([...c.rarities], existing)
                    .filter((rarity) => !existing.includes(rarity))
                    .map((rarity) => ({ cardId, rarity }))
            })
            const created =
                skuData.length > 0 ? await tx.cardSku.createManyAndReturn({ data: skuData, skipDuplicates: true, select: { id: true } }) : []
            const createdSkus = created.length
            // 只把這次新建的品項補到這盒的販售（價格、開出張數之後再填）；開團時沒勾的舊品項維持不賣
            await addSaleItemsForSkus(tx, box.id, created.map((s) => s.id))

            await tx.auditLog.create({
                data: {
                    shopId,
                    boxId: box.id,
                    actorUserId: auth.user.id,
                    actionType: 'CARD_IMPORT',
                    afterVal: {
                        cardCount: cards.length,
                        cardNumbers: cards.map((c) => c.cardNumber),
                        createdSkus,
                        zhMode: exactZh ? 'exact' : 'keep',
                        skippedInvalid: skippedCount,
                        skippedNoRarity: noRarity.map((c) => c.cardNumber),
                    },
                },
            })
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
    } catch (error) {
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}
