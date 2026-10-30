import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'

export async function GET() {
    try {
        // 1. 建立或取得測試盒 1307
        const box = await prisma.box.upsert({
            where: { code: '1307' },
            update: {},
            create: {
                code: '1307',
                name: '第 1307 彈補充包',
                releaseDate: new Date('2026-10-31'),
                openAt: new Date('2026-10-26'),
                closeAt: new Date('2026-10-30'),
                status: 'OPEN',
            },
        })

        // 2. 建立測試卡片與 SKU 品項
        const card1 = await prisma.card.create({
            data: {
                boxId: box.id,
                cardNumber: '1307-JP001',
                name: 'S-Force 智勇丸',
                imageUrl: 'https://images.ygocdb.com/card/100311029_1.jpg',
                skus: {
                    create: [
                        { rarity: 'R' },
                        { rarity: 'UR' },
                        { rarity: 'QCSER' },
                    ],
                },
            },
        })

        const card2 = await prisma.card.create({
            data: {
                boxId: box.id,
                cardNumber: '1307-JP002',
                name: '灰流麗 (復刻版)',
                imageUrl: 'https://images.ygocdb.com/card/100310001_1.jpg',
                skus: {
                    create: [
                        { rarity: 'N' },
                        { rarity: 'SER' },
                    ],
                },
            },
        })

        // 3. 建立一個測試玩家
        const user = await prisma.user.upsert({
            where: { lineUserId: 'test_line_user_danny' },
            update: {},
            create: {
                lineUserId: 'test_line_user_danny',
                lineDisplayName: 'Danny (開發測試)',
                groupNickname: '三把火',
                role: 'PLAYER',
                status: 'APPROVED',
            },
        })

        return NextResponse.json({ success: true, message: '測試資料塞入成功！', box, user })
    } catch (error: any) {
        return NextResponse.json({ success: false, error: error.message }, { status: 500 })
    }
}