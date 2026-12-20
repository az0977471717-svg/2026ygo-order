import { shopSaleWhere } from '@/lib/core/shop'
import { NextResponse } from 'next/server'
import { prisma } from '@/lib/core/prisma'
import { requireStaff } from '@/lib/core/current-user'
import { serverErrorMessage } from '@/lib/core/api-error'
import { unpricedNeededWhere } from '@/lib/box/price-lock-where'

// 後台首頁單卡預購的統計：訂購張數、人數、品項數、卡表張數，以及流程進度需要的定價狀態、剩卡有沒有導出過露天
export async function GET(_request: Request, { params }: { params: Promise<{ code: string }> }) {
    try {
        const auth = await requireStaff()
        if ('error' in auth) return auth.error

        const { code } = await params
        // box：這盒的單卡預購
        const box = await prisma.sale.findFirst({
            where: await shopSaleWhere(code),
            select: { id: true, pricesLockedAt: true, allocatedAt: true, box: { select: { _count: { select: { cards: true } } } } },
        })
        if (!box) {
            return NextResponse.json({ success: false, error: '這盒沒有單卡預購' }, { status: 404 })
        }

        const where = { status: 'ACTIVE', order: { saleId: box.id } }
        const [demandQty, bySku, byOrder, unpricedOrderedSkuCount, rutenExportedCount] = await Promise.all([
            prisma.orderCardTicket.count({ where }),
            prisma.orderCardTicket.groupBy({ by: ['skuId'], where }),
            prisma.orderCardTicket.groupBy({ by: ['orderId'], where }),
            // 還要定價但還沒定價的品項（與定版的檢查條件共用：公布後只算有配到卡的）
            prisma.saleItem.count({ where: unpricedNeededWhere(box.id, !!box.allocatedAt) }),
            prisma.saleItem.count({ where: { saleId: box.id, rutenExportedAt: { not: null } } }),
        ])

        return NextResponse.json({
            success: true,
            stats: {
                cardCount: box.box._count.cards,
                orderedSkuCount: bySku.length,
                demandQty,
                userCount: byOrder.length, // 一位玩家在一個卡盒只有一張訂單
                pricesLockedAt: box.pricesLockedAt?.toISOString() ?? null,
                unpricedOrderedSkuCount,
                rutenExportedCount,
            },
        })
    } catch (error) {
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}
