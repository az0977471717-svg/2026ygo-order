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

        let importedCount = 0

        // 2. 迴圈批次處理（具備防重複 upsert 機制）
        for (const item of cardsData) {
            if (!item.cardNumber || !item.name) continue

            const card = await prisma.card.upsert({
                where: {
                    boxId_cardNumber: {
                        boxId: box.id,
                        cardNumber: item.cardNumber,
                    },
                },
                update: {
                    name: item.name,
                    imageUrl: item.imageUrl || '',
                },
                create: {
                    boxId: box.id,
                    cardNumber: item.cardNumber,
                    name: item.name,
                    imageUrl: item.imageUrl || '',
                },
            })

            // 3. 處理稀有度 SKU
            if (item.rarities && Array.isArray(item.rarities)) {
                for (const rarity of item.rarities) {
                    const existingSku = await prisma.cardSku.findFirst({
                        where: {
                            cardId: card.id,
                            rarity: rarity,
                        },
                    })

                    if (!existingSku) {
                        await prisma.cardSku.create({
                            data: {
                                cardId: card.id,
                                rarity: rarity,
                            },
                        })
                    }
                }
            }

            importedCount++
        }

        return NextResponse.json({
            success: true,
            message: `成功匯入/更新 ${importedCount} 筆卡片資料！`
        })
    } catch (error: any) {
        return NextResponse.json({ success: false, error: error.message }, { status: 500 })
    }
}