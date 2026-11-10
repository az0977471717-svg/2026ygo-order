import { shopBoxWhere } from '@/lib/core/shop'
import { NextResponse } from 'next/server'
import { prisma } from '@/lib/core/prisma'
import { requireAdmin } from '@/lib/core/current-user'
import { serverErrorMessage } from '@/lib/core/api-error'

// 後台首頁的卡盒統計：訂購張數、人數、品項數、卡表張數，以及流程進度需要的定價狀態
export async function GET(_request: Request, { params }: { params: Promise<{ code: string }> }) {
    try {
        const auth = await requireAdmin()
        if ('error' in auth) return auth.error

        const { code } = await params
        const box = await prisma.box.findUnique({
            where: await shopBoxWhere(code),
            select: { id: true, pricesLockedAt: true, _count: { select: { cards: true } } },
        })
        if (!box) {
            return NextResponse.json({ success: false, error: '找不到此卡盒' }, { status: 404 })
        }

        const where = { status: 'ACTIVE', order: { boxId: box.id } }
        const [demandQty, bySku, byOrder, unpricedOrderedSkuCount] = await Promise.all([
            prisma.orderCardTicket.count({ where }),
            prisma.orderCardTicket.groupBy({ by: ['skuId'], where }),
            prisma.orderCardTicket.groupBy({ by: ['orderId'], where }),
            // 有人訂、還沒定價的品項（同定版的檢查條件）；沒人訂的品項不用定價
            prisma.cardSku.count({ where: { card: { boxId: box.id }, referencePrice: null, tickets: { some: { status: 'ACTIVE' } } } }),
        ])

        return NextResponse.json({
            success: true,
            stats: {
                cardCount: box._count.cards,
                orderedSkuCount: bySku.length,
                demandQty,
                userCount: byOrder.length, // 一位玩家在一個卡盒只有一張訂單
                pricesLockedAt: box.pricesLockedAt?.toISOString() ?? null,
                unpricedOrderedSkuCount,
            },
        })
    } catch (error: any) {
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}
