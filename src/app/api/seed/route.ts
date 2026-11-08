import { getCurrentShopId, shopBoxWhere } from '@/lib/shop'
import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireAdmin } from '@/lib/current-user'
import { revalidateBox } from '@/lib/catalog'
import { serverErrorMessage } from '@/lib/api-error'

const DAY_MS = 24 * 60 * 60 * 1000

const TEST_CARDS = [
    {
        cardNumber: '1307-JP001',
        name: 'S-Force 智勇丸',
        imageUrl: 'https://images.ygocdb.com/card/100311029_1.jpg',
        rarities: ['R', 'UR', 'QCSER'],
    },
    {
        cardNumber: '1307-JP002',
        name: '灰流麗 (復刻版)',
        imageUrl: 'https://images.ygocdb.com/card/100310001_1.jpg',
        rarities: ['N', 'SER'],
    },
]

// 使用 POST：會寫入資料的操作不應該用 GET（避免被預先載入或爬蟲誤觸）
// 全部使用 upsert，重複呼叫也不會出錯；僅限管理員
export async function POST() {
    try {
        const auth = await requireAdmin()
        if ('error' in auth) return auth.error

        // 預購期間以「現在」為基準，確保測試盒每次初始化後都可以下單
        const now = Date.now()
        const period = {
            openAt: new Date(now - DAY_MS),
            closeAt: new Date(now + 7 * DAY_MS),
            releaseDate: new Date(now + 8 * DAY_MS),
            status: 'OPEN',
        }

        // 1. 建立或重設測試盒 1307
        const box = await prisma.box.upsert({
            where: await shopBoxWhere('1307'),
            update: period,
            create: {
                shopId: await getCurrentShopId(),
                code: '1307',
                name: '第 1307 彈補充包',
                ...period,
            },
        })

        // 2. 建立測試卡片與 SKU 品項
        for (const c of TEST_CARDS) {
            const card = await prisma.card.upsert({
                where: { boxId_cardNumber: { boxId: box.id, cardNumber: c.cardNumber } },
                update: {},
                create: { boxId: box.id, cardNumber: c.cardNumber, name: c.name, imageUrl: c.imageUrl },
            })
            for (const rarity of c.rarities) {
                await prisma.cardSku.upsert({
                    where: { cardId_rarity: { cardId: card.id, rarity } },
                    update: {},
                    create: { cardId: card.id, rarity },
                })
            }
        }

        // 管理員在大廳按初始化後要馬上看到卡盒，這裡立即過期（罕見操作，不會造成擊穿）
        revalidateBox(box.code, true)
        return NextResponse.json({ success: true, message: '測試資料塞入成功！', box })
    } catch (error: any) {
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}
