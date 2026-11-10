import { shopBoxWhere } from '@/lib/core/shop'
import { NextResponse } from 'next/server'
import { prisma } from '@/lib/core/prisma'
import { cardName } from '@/lib/box/display-name'
import { requireAdmin } from '@/lib/core/current-user'
import { serverErrorMessage } from '@/lib/core/api-error'

// 開盒配卡、定價共用的品項清單：一個品項一行，只帶張數統計，不帶卡圖與號碼牌明細
// - 預設：有人訂購的品項（含卡盒基本資料）
// - ?empty=1：無人訂購的品項（頁面展開時才載入）
export async function GET(request: Request, { params }: { params: Promise<{ code: string }> }) {
    try {
        const auth = await requireAdmin()
        if ('error' in auth) return auth.error

        const { code } = await params
        const empty = new URL(request.url).searchParams.get('empty') === '1'

        const box = await prisma.box.findUnique({
            where: await shopBoxWhere(code),
            select: { id: true, code: true, name: true, status: true, closeAt: true, allocatedAt: true, pricesLockedAt: true },
        })
        if (!box) {
            return NextResponse.json({ success: false, error: '找不到此卡盒' }, { status: 404 })
        }

        // 每個品項的有效張數，依是否配到分開計
        const counts = await prisma.orderCardTicket.groupBy({
            by: ['skuId', 'isAllocated'],
            where: { status: 'ACTIVE', order: { boxId: box.id } },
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

        const skus = await prisma.cardSku.findMany({
            where: {
                card: { boxId: box.id },
                id: empty ? { notIn: orderedIds } : { in: orderedIds },
            },
            select: {
                id: true,
                rarity: true,
                pulledQty: true,
                pulledQtyPrefilled: true,
                referencePrice: true,
                card: { select: { cardNumber: true, name: true, nameZh: true } },
            },
        })

        const rows = skus
            .map((s) => ({
                skuId: s.id,
                cardNumber: s.card.cardNumber,
                name: cardName(s.card),
                nameJp: s.card.name,
                rarity: s.rarity,
                pulledQty: s.pulledQty,
                prefilled: s.pulledQtyPrefilled,
                price: s.referencePrice,
                demand: demand.get(s.id)?.demand ?? 0,
                allocated: demand.get(s.id)?.allocated ?? 0,
            }))
            // 依卡號排序，同卡號依品項建立順序（即匯入時的稀有度順序）
            .sort((a, b) => a.cardNumber.localeCompare(b.cardNumber) || a.skuId - b.skuId)

        if (empty) return NextResponse.json({ success: true, rows })

        const [emptyCount, prefilledEmptyCount, checkedOutCount, rarityRows, rarityGroups] = await Promise.all([
            prisma.cardSku.count({ where: { card: { boxId: box.id }, id: { notIn: orderedIds } } }),
            // 無人訂購、開出張數還是預填沒確認的（區塊收合、沒載入時也要能在公布前提醒）
            prisma.cardSku.count({
                where: { card: { boxId: box.id }, id: { notIn: orderedIds }, pulledQty: { not: null }, pulledQtyPrefilled: true },
            }),
            prisma.order.count({ where: { boxId: box.id, checkedOutAt: { not: null } } }),
            // 這盒有哪些稀有度（批量定價的選項，不用先載入全部品項）
            prisma.cardSku.findMany({
                where: { card: { boxId: box.id } },
                distinct: ['rarity'],
                orderBy: { id: 'asc' },
                select: { rarity: true },
            }),
            // 每個稀有度有幾個品項（品項少的稀有度在定價頁顯示快捷按鈕）
            prisma.cardSku.groupBy({ by: ['rarity'], where: { card: { boxId: box.id } }, _count: { _all: true } }),
        ])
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
                rarities: rarityRows.map((r) => r.rarity),
                rarityCounts: Object.fromEntries(rarityGroups.map((g) => [g.rarity, g._count._all])),
            },
            rows,
        })
    } catch (error: any) {
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}
