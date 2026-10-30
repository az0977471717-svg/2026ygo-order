import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'

export async function POST(request: Request) {
    try {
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

        // 2. 整批包在交易中，任一筆失敗就全部回滾，不會只匯入一半
        const { importedCount, skippedCount } = await prisma.$transaction(
            async (tx) => {
                let importedCount = 0
                let skippedCount = 0

                for (const item of cardsData) {
                    if (!item?.cardNumber || !item?.name) {
                        skippedCount++
                        continue
                    }

                    // imageUrl 沒提供時不覆蓋既有圖片；新建時存 null 而非空字串
                    const imageUrl = typeof item.imageUrl === 'string' && item.imageUrl.trim() ? item.imageUrl.trim() : null

                    const card = await tx.card.upsert({
                        where: {
                            boxId_cardNumber: {
                                boxId: box.id,
                                cardNumber: item.cardNumber,
                            },
                        },
                        update: {
                            name: item.name,
                            ...(imageUrl ? { imageUrl } : {}),
                        },
                        create: {
                            boxId: box.id,
                            cardNumber: item.cardNumber,
                            name: item.name,
                            imageUrl,
                        },
                    })

                    // 3. 處理稀有度 SKU（利用 (cardId, rarity) 唯一鍵 upsert，避免重複建立）
                    if (Array.isArray(item.rarities)) {
                        for (const rarity of item.rarities) {
                            if (typeof rarity !== 'string' || !rarity.trim()) continue
                            await tx.cardSku.upsert({
                                where: { cardId_rarity: { cardId: card.id, rarity: rarity.trim() } },
                                update: {},
                                create: { cardId: card.id, rarity: rarity.trim() },
                            })
                        }
                    }

                    importedCount++
                }

                return { importedCount, skippedCount }
            },
            { timeout: 60_000 } // 大量卡表時預設 5 秒交易逾時不夠用
        )

        return NextResponse.json({
            success: true,
            message: `成功匯入/更新 ${importedCount} 筆卡片資料！` + (skippedCount ? `（略過 ${skippedCount} 筆缺少卡號或卡名的資料）` : ''),
        })
    } catch (error: any) {
        return NextResponse.json({ success: false, error: error.message }, { status: 500 })
    }
}
