import { NextResponse } from 'next/server'
import { prisma } from '@/lib/core/prisma'
import { requireAdmin } from '@/lib/core/current-user'
import { serverErrorMessage } from '@/lib/core/api-error'

// 選卡盒精靈第一步：店裡的型錄（卡盒），依發售日新到舊
// 每盒帶卡片數、品項數、有卡圖的卡片數，以及販售（目前一盒最多一次；沒有販售的才能在精靈裡選）
export async function GET() {
    try {
        const auth = await requireAdmin()
        if ('error' in auth) return auth.error

        const boxes = await prisma.box.findMany({
            where: { shopId: auth.user.shopId },
            orderBy: [{ releaseDate: 'desc' }, { id: 'desc' }],
            select: {
                code: true,
                name: true,
                releaseDate: true,
                cards: { select: { imageUrl: true, _count: { select: { skus: true } } } },
                sales: { orderBy: { id: 'asc' }, take: 1, select: { kind: true, status: true } },
            },
        })

        return NextResponse.json({
            success: true,
            boxes: boxes.map((b) => ({
                code: b.code,
                name: b.name,
                releaseDate: b.releaseDate,
                cardCount: b.cards.length,
                skuCount: b.cards.reduce((sum, c) => sum + c._count.skus, 0),
                imageCount: b.cards.filter((c) => c.imageUrl).length,
                sale: b.sales[0] ?? null,
            })),
        })
    } catch (error: unknown) {
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}
