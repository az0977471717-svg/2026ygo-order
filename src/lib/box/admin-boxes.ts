import 'server-only'

import { prisma } from '@/lib/core/prisma'
import { pendingReturnWhere } from '@/lib/returns/returns'
import { EMPTY_STOCK, type BoxStock, type SaleSummary } from './box-sales'
import { shopSoldBySku } from '@/lib/inventory/shop-sold'

// 後台卡盒清單（後台首頁、卡盒功能頁頁首的切換卡盒共用；格式見 admin/_components/box-list 的 BoxSummary）
// 每盒帶上所有販售（單卡預購、每一次露天上架，見 lib/box/box-sales）與待審核退卡數
// 另外把單卡預購的狀態與時間攤平在卡盒上（status、openAt⋯）：頁首的卡盒標示、流程進度、群友看到什麼都是看單卡預購；
// 沒有單卡預購時 status = 'NONE'

const saleSelect = {
    id: true,
    kind: true,
    status: true,
    openAt: true,
    closeAt: true,
    allocatedAt: true,
    pricesLockedAt: true,
    leftoverClosedAt: true,
    createdAt: true,
} as const

const boxSelect = {
    id: true,
    code: true,
    name: true,
    mode: true,
    category: true,
    releaseDate: true,
    _count: { select: { cards: true } },
    sales: { orderBy: { id: 'asc' }, select: saleSelect },
} as const

type Row = {
    id: number
    code: string
    name: string
    mode: string
    category: string
    releaseDate: Date
    _count: { cards: number }
    sales: { id: number; kind: string; status: string; openAt: Date | null; closeAt: Date | null; allocatedAt: Date | null; pricesLockedAt: Date | null; leftoverClosedAt: Date | null; createdAt: Date }[]
}

const iso = (d: Date | null) => d?.toISOString() ?? null

async function summarize(rows: Row[], shopId: string) {
    const saleIds = rows.flatMap((b) => b.sales.filter((s) => s.kind === 'STOCK').map((s) => s.id))
    const allSaleIds = rows.flatMap((b) => b.sales.map((s) => s.id))
    const [qtyRows, stockRows, exportRows, returnTickets, skuRows] = await Promise.all([
        saleIds.length > 0
            ? prisma.saleItem.groupBy({ by: ['saleId'], where: { saleId: { in: saleIds } }, _sum: { pulledQty: true } })
            : Promise.resolve([]),
        saleIds.length > 0
            ? prisma.saleItem.groupBy({ by: ['saleId'], where: { saleId: { in: saleIds }, OR: [{ pulledQty: { gt: 0 } }, { rutenExportedAt: { not: null } }] }, _count: { _all: true } })
            : Promise.resolve([]),
        // 導出露天的狀況：有導出標記的品項數與最後一次導出的張數（清除導出標記的不算）
        allSaleIds.length > 0
            ? prisma.saleItem.groupBy({
                  by: ['saleId'],
                  where: { saleId: { in: allSaleIds }, rutenExportedAt: { not: null } },
                  _count: { _all: true },
                  _sum: { rutenExportedQty: true },
              })
            : Promise.resolve([]),
        prisma.orderCardTicket.findMany({
            where: { ...pendingReturnWhere(), order: { sale: { box: { shopId, id: { in: rows.map((b) => b.id) } } } } },
            select: { order: { select: { sale: { select: { boxId: true } } } } },
        }),
        // 庫存：有手上現貨、掛在露天（導出張數）或露天已賣的品項
        prisma.cardSku.findMany({
            where: { card: { boxId: { in: rows.map((b) => b.id) } }, OR: [{ onHandQty: { gt: 0 } }, { rutenListedQty: { gt: 0 } }, { rutenSoldQty: { gt: 0 } }] },
            select: { id: true, onHandQty: true, rutenListedQty: true, rutenSoldQty: true, card: { select: { boxId: true } } },
        }),
    ])
    // 群內現貨、露天賣掉的從手上現貨扣（先用手上現貨）；共用池：掛在露天的不扣
    const shopSold = await shopSoldBySku(prisma, skuRows.map((s) => s.id))
    const stockByBox = new Map<number, BoxStock>()
    for (const s of skuRows) {
        const t = stockByBox.get(s.card.boxId) ?? { ...EMPTY_STOCK }
        t.ruten += s.rutenListedQty
        t.sold += s.rutenSoldQty
        t.onHand += s.onHandQty
        if (s.rutenListedQty > 0) t.listedItems += 1
        t.handFree += Math.max(0, s.onHandQty - s.rutenSoldQty - (shopSold.get(s.id) ?? 0))
        stockByBox.set(s.card.boxId, t)
    }
    const qtyOf = new Map(qtyRows.map((r) => [r.saleId, r._sum.pulledQty ?? 0]))
    const stockItemsOf = new Map(stockRows.map((r) => [r.saleId, r._count._all]))
    const exportOf = new Map(exportRows.map((r) => [r.saleId, { items: r._count._all, qty: r._sum.rutenExportedQty ?? 0 }]))
    const returnsByBox = new Map<number, number>()
    for (const t of returnTickets) {
        const boxId = t.order.sale.boxId
        returnsByBox.set(boxId, (returnsByBox.get(boxId) ?? 0) + 1)
    }
    return rows.map(({ id, sales, releaseDate, _count, ...b }) => {
        const list: SaleSummary[] = sales.map((s) => ({
            ...s,
            openAt: iso(s.openAt),
            closeAt: iso(s.closeAt),
            allocatedAt: iso(s.allocatedAt),
            pricesLockedAt: iso(s.pricesLockedAt),
            leftoverClosedAt: iso(s.leftoverClosedAt),
            createdAt: s.createdAt.toISOString(),
            totalQty: qtyOf.get(s.id) ?? 0,
            stockItems: stockItemsOf.get(s.id) ?? 0,
            exportedItems: exportOf.get(s.id)?.items ?? 0,
            exportedQty: exportOf.get(s.id)?.qty ?? 0,
        }))
        const preorder = list.find((s) => s.kind === 'PREORDER')
        return {
            ...b,
            cardCount: _count.cards,
            releaseDate: releaseDate.toISOString(),
            sales: list,
            kind: preorder ? 'PREORDER' : null,
            status: preorder?.status ?? 'NONE',
            openAt: preorder?.openAt ?? null,
            closeAt: preorder?.closeAt ?? null,
            allocatedAt: preorder?.allocatedAt ?? null,
            leftoverClosedAt: preorder?.leftoverClosedAt ?? null,
            pendingReturns: returnsByBox.get(id) ?? 0,
            stock: stockByBox.get(id) ?? EMPTY_STOCK,
        }
    })
}

export async function listAdminBoxes(shopId: string) {
    const rows = await prisma.box.findMany({ where: { shopId }, orderBy: { releaseDate: 'desc' }, select: boxSelect })
    return summarize(rows, shopId)
}

// 一盒（卡盒功能頁頁首的卡盒標示）；找不到回傳 null
export async function loadAdminBox(shopId: string, code: string) {
    const row = await prisma.box.findUnique({ where: { shopId_code: { shopId, code } }, select: boxSelect })
    return row ? (await summarize([row], shopId))[0] : null
}
