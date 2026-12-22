import { NextResponse } from 'next/server'
import { prisma } from '@/lib/core/prisma'
import { requireStaff } from '@/lib/core/current-user'
import { shopSaleWhere } from '@/lib/core/shop'
import { sellableLeftovers } from '@/lib/inventory/inventory'
import { cardName } from '@/lib/box/display-name'
import { serverErrorMessage } from '@/lib/core/api-error'

// 查詢某盒已公布配卡後的剩卡清單（給後台「代加剩卡」使用）
// 不要求價格已定版（公布配卡後、定版前即可代加剩卡），且只回傳 qty > 0 的品項
export async function GET(_request: Request, { params }: { params: Promise<{ code: string }> }) {
    try {
        const auth = await requireStaff()
        if ('error' in auth) return auth.error

        const box = await prisma.sale.findFirst({
            where: await shopSaleWhere((await params).code),
            select: { id: true, status: true, allocatedAt: true },
        })
        if (!box) return NextResponse.json({ success: false, error: '找不到此卡盒' }, { status: 404 })
        if (!box.allocatedAt) return NextResponse.json({ success: false, error: '尚未公布配卡結果' }, { status: 409 })
        if (box.status === 'ARCHIVED') return NextResponse.json({ success: false, error: '這盒的單卡預購已結束' }, { status: 409 })

        const leftovers = await sellableLeftovers(prisma, box.id)
        const skuIds = [...leftovers.entries()].filter(([, qty]) => qty > 0).map(([skuId]) => skuId)
        if (skuIds.length === 0) {
            return NextResponse.json({ success: true, items: [] })
        }

        const saleItems = await prisma.saleItem.findMany({
            where: { saleId: box.id, skuId: { in: skuIds } },
            select: {
                referencePrice: true,
                sku: { select: { id: true, rarity: true, card: { select: { cardNumber: true, name: true, nameZh: true } } } },
            },
        })

        const items = saleItems
            .map(({ sku, referencePrice }) => ({
                skuId: sku.id,
                cardNumber: sku.card.cardNumber,
                name: cardName(sku.card),
                nameJp: sku.card.name,
                rarity: sku.rarity,
                qty: leftovers.get(sku.id) ?? 0,
                groupPrice: referencePrice,
            }))
            .filter((i) => i.qty > 0)
            .sort((a, b) => a.cardNumber.localeCompare(b.cardNumber) || a.skuId - b.skuId)

        return NextResponse.json({ success: true, items })
    } catch (error) {
        console.error('查詢後台庫存清單失敗:', error)
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}
