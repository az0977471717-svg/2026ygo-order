import 'server-only'

import { prisma } from '@/lib/core/prisma'
import { pendingReturnWhere } from '@/lib/returns/returns'

// 後台卡盒清單（後台首頁總覽、卡盒功能頁頁首的切換卡盒共用；格式見 admin/_components/box-list 的 BoxSummary）
// 只帶分組、狀態標籤需要的欄位與各盒待審核退卡數；已封存的排到最後
// 狀態與時間來自這盒的販售（目前一盒最多一次販售）；還沒有販售的卡盒（選卡盒精靈做到一半）當作準備中、hasSale = false
export async function listAdminBoxes(shopId: string) {
    const [boxes, returnTickets] = await Promise.all([
        prisma.box.findMany({
            where: { shopId },
            orderBy: { releaseDate: 'desc' },
            select: {
                id: true,
                code: true,
                name: true,
                sales: {
                    orderBy: { id: 'asc' },
                    take: 1,
                    select: { kind: true, status: true, openAt: true, closeAt: true, allocatedAt: true, leftoverClosedAt: true },
                },
            },
        }),
        prisma.orderCardTicket.findMany({
            where: { ...pendingReturnWhere(), order: { sale: { box: { shopId } } } },
            select: { order: { select: { sale: { select: { boxId: true } } } } },
        }),
    ])

    const returnsByBox = new Map<number, number>()
    for (const t of returnTickets) {
        const boxId = t.order.sale.boxId
        returnsByBox.set(boxId, (returnsByBox.get(boxId) ?? 0) + 1)
    }
    return boxes
        .map(({ id, sales, ...b }) => ({
            ...b,
            ...(sales[0] ?? { kind: null, status: 'DRAFT', openAt: null, closeAt: null, allocatedAt: null, leftoverClosedAt: null }),
            hasSale: sales.length > 0,
            pendingReturns: returnsByBox.get(id) ?? 0,
        }))
        .sort((a, b) => Number(a.status === 'ARCHIVED') - Number(b.status === 'ARCHIVED'))
}
