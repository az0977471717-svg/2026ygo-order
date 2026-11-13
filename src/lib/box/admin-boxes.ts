import 'server-only'

import { prisma } from '@/lib/core/prisma'
import { pendingReturnWhere } from '@/lib/returns/returns'

// 後台卡盒清單（後台首頁總覽、卡盒功能頁頁首的切換卡盒共用；格式見 admin/_components/box-list 的 BoxSummary）
// 只帶分組、狀態標籤需要的欄位與各盒待審核退卡數；已封存的排到最後
export async function listAdminBoxes(shopId: string) {
    const [boxes, returnTickets] = await Promise.all([
        prisma.box.findMany({
            where: { shopId },
            orderBy: { releaseDate: 'desc' },
            select: {
                id: true,
                code: true,
                name: true,
                status: true,
                openAt: true,
                closeAt: true,
                allocatedAt: true,
                leftoverClosedAt: true,
            },
        }),
        prisma.orderCardTicket.findMany({
            where: { ...pendingReturnWhere(), order: { box: { shopId } } },
            select: { order: { select: { boxId: true } } },
        }),
    ])

    const returnsByBox = new Map<number, number>()
    for (const t of returnTickets) {
        returnsByBox.set(t.order.boxId, (returnsByBox.get(t.order.boxId) ?? 0) + 1)
    }
    return boxes
        .map(({ id, ...b }) => ({ ...b, pendingReturns: returnsByBox.get(id) ?? 0 }))
        .sort((a, b) => Number(a.status === 'ARCHIVED') - Number(b.status === 'ARCHIVED'))
}
