import { shopSaleWhere } from '@/lib/core/shop'
import { NextResponse } from 'next/server'
import { prisma } from '@/lib/core/prisma'
import { cardName } from '@/lib/box/display-name'
import { requireStaff } from '@/lib/core/current-user'
import { serverErrorMessage } from '@/lib/core/api-error'
import { sellableLeftovers } from '@/lib/inventory/inventory'

// 開盒配卡、定價共用的品項清單：一個品項一行，只帶張數統計，不帶卡圖與號碼牌明細
// - 預設：有人訂購的品項（含卡盒基本資料）
// - ?empty=1：無人訂購的品項（頁面展開時才載入）
export async function GET(request: Request, { params }: { params: Promise<{ code: string }> }) {
    try {
        const auth = await requireStaff()
        if ('error' in auth) return auth.error

        const { code } = await params
        const empty = new URL(request.url).searchParams.get('empty') === '1'

        // 這盒的販售（目前一盒一次販售）；box.id = 販售 id、box.boxId = 卡盒 id
        const sale = await prisma.sale.findFirst({
            where: await shopSaleWhere(code),
            select: { id: true, boxId: true, status: true, closeAt: true, allocatedAt: true, pricesLockedAt: true, box: { select: { code: true, name: true } } },
        })
        const box = sale && { ...sale, code: sale.box.code, name: sale.box.name }
        if (!box) {
            return NextResponse.json({ success: false, error: '找不到此卡盒' }, { status: 404 })
        }

        // 每個品項的有效張數，依是否配到分開計
        const counts = await prisma.orderCardTicket.groupBy({
            by: ['skuId', 'isAllocated'],
            where: { status: 'ACTIVE', order: { saleId: box.id } },
            _count: { _all: true },
        })
        const demand = new Map<number, { demand: number; allocated: number }>()
        for (const c of counts) {
            const entry = demand.get(c.skuId) ?? { demand: 0, allocated: 0 }
            entry.demand += c._count._all
            if (c.isAllocated) entry.allocated += c._count._all
            demand.set(c.skuId, entry)
        }
        const orderedIds = [...demand.keys()]

        // 開出張數、價格在這次販售的販售品項上
        const items = await prisma.saleItem.findMany({
            where: {
                saleId: box.id,
                skuId: empty ? { notIn: orderedIds } : { in: orderedIds },
            },
            select: {
                pulledQty: true,
                pulledQtyPrefilled: true,
                referencePrice: true,
                sku: { select: { id: true, rarity: true, card: { select: { cardNumber: true, name: true, nameZh: true } } } },
            },
        })

        const rows = items
            .map(({ sku: s, ...i }) => ({
                skuId: s.id,
                cardNumber: s.card.cardNumber,
                name: cardName(s.card),
                nameJp: s.card.name,
                rarity: s.rarity,
                pulledQty: i.pulledQty,
                prefilled: i.pulledQtyPrefilled,
                price: i.referencePrice,
                demand: demand.get(s.id)?.demand ?? 0,
                allocated: demand.get(s.id)?.allocated ?? 0,
            }))
            // 依卡號排序，同卡號依品項建立順序（即匯入時的稀有度順序）
            .sort((a, b) => a.cardNumber.localeCompare(b.cardNumber) || a.skuId - b.skuId)

        if (empty) return NextResponse.json({ success: true, rows })

        const [emptyCount, prefilledEmptyCount, checkedOutCount, saleSkus, leftovers] = await Promise.all([
            prisma.saleItem.count({ where: { saleId: box.id, skuId: { notIn: orderedIds } } }),
            // 無人訂購、開出張數還是預填沒確認的（區塊收合、沒載入時也要能在公布前提醒）
            prisma.saleItem.count({
                where: { saleId: box.id, skuId: { notIn: orderedIds }, pulledQty: { not: null }, pulledQtyPrefilled: true },
            }),
            prisma.order.count({ where: { saleId: box.id, checkedOutAt: { not: null } } }),
            // 只統計這次販售實際上架（saleItem）的稀有度與品項數（避免選卡排除的稀有度出現「載入中...」）
            prisma.saleItem.findMany({
                where: { saleId: box.id },
                orderBy: { skuId: 'asc' },
                select: { skuId: true, referencePrice: true, sku: { select: { rarity: true } } },
            }),
            // 公布配卡後才有剩卡（與群友卡盒頁同一套算法）
            box.allocatedAt ? sellableLeftovers(prisma, box.id) : Promise.resolve(new Map<number, number>()),
        ])
        // 有剩卡但還沒定價的品項：群友在剩卡加購買不到（定版確認視窗與定版後橫幅提醒）
        const unpricedLeftoverCount = saleSkus.filter((s) => s.referencePrice === null && (leftovers.get(s.skuId) ?? 0) > 0).length
        const rarities: string[] = []
        const rarityCounts: Record<string, number> = {}
        for (const { sku } of saleSkus) {
            if (!(sku.rarity in rarityCounts)) {
                rarities.push(sku.rarity)
                rarityCounts[sku.rarity] = 0
            }
            rarityCounts[sku.rarity]++
        }
        return NextResponse.json({
            success: true,
            box: {
                code: box.code,
                name: box.name,
                status: box.status,
                closeAt: box.closeAt,
                allocatedAt: box.allocatedAt,
                pricesLockedAt: box.pricesLockedAt,
                emptyCount,
                prefilledEmptyCount,
                checkedOutCount,
                unpricedLeftoverCount,
                rarities,
                rarityCounts,
            },
            rows,
        })
    } catch (error) {
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}
