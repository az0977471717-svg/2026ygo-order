import 'server-only'

import type { Prisma } from '@/generated/prisma/client'
import { getCurrentShopId } from '@/lib/core/shop'
import { lockSaleInBox } from '@/lib/core/box-lock'
import { ReturnConflict } from '@/lib/returns/return-review'

// 群內現貨訂單的後台操作（交易內使用）
// - 代為退卡：只退還沒結帳的卡，不遞補（群內現貨沒有排隊），退掉的卡回到「還能賣」；群友自己不能退群內現貨
//   呼叫端在交易外要 revalidateLobbyLeftovers()，大廳的現貨張數才會即時更新

export const SHOP_RETURN_SELECT = {
    id: true,
    skuId: true,
    orderedPrice: true,
    order: { select: { id: true, userId: true, round: true, saleId: true } },
} satisfies Prisma.OrderCardTicketSelect

// 退掉群內現貨還沒結帳的卡；ticketIds 要全部有效，否則整批不退
export async function shopReturnInTx(
    tx: Prisma.TransactionClient,
    sale: { id: number; boxId: number },
    ticketIds: number[],
    { reason, actorUserId }: { reason: string; actorUserId: string }
) {
    // 鎖卡盒與所有販售：退回的張數跟下單、撥給露天依序執行
    if (!(await lockSaleInBox(tx, sale.id, sale.boxId))) throw new ReturnConflict('找不到此卡盒')
    const tickets = await tx.orderCardTicket.findMany({
        where: { id: { in: ticketIds }, status: 'ACTIVE', unitPriceSnapshot: null, order: { saleId: sale.id, checkedOutAt: null } },
        orderBy: { id: 'desc' },
        select: SHOP_RETURN_SELECT,
    })
    if (tickets.length !== ticketIds.length) throw new ReturnConflict('有卡片狀態剛剛變了（可能已退或已結帳），請重新整理')
    const now = new Date()
    const updated = await tx.orderCardTicket.updateMany({
        where: { id: { in: ticketIds }, status: 'ACTIVE', unitPriceSnapshot: null },
        data: { status: 'CANCELLED', cancelledAt: now, isAllocated: false, returnRequestedAt: null },
    })
    if (updated.count !== ticketIds.length) throw new ReturnConflict('有卡片狀態剛剛變了（可能已退或已結帳），請重新整理')
    const shopId = await getCurrentShopId()
    await tx.auditLog.createMany({
        data: tickets.map((t) => ({
            shopId,
            boxId: sale.boxId,
            saleId: sale.id,
            actorUserId,
            targetUserId: t.order.userId,
            actionType: 'TICKET_RETURN_BY_ADMIN',
            skuId: t.skuId,
            ticketIds: [t.id],
            beforeVal: { status: 'ACTIVE', isAllocated: true },
            afterVal: { status: 'CANCELLED', backfill: false, shop: true, round: t.order.round, price: t.orderedPrice, reason },
        })),
    })
    return tickets.length
}
