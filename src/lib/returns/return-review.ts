import 'server-only'

import { getCurrentShopId } from '@/lib/core/shop'
import type { Prisma } from '@/generated/prisma/client'
import { backfillCandidates, returnedUsersBySku } from '@/lib/order/leftover'

// 管理員審核退卡申請（只在伺服器端、交易內使用）：退卡申請頁依玩家 / 品項批次審核（/api/admin/boxes/[code]/returns）
// - 核准：該卡改為 CANCELLED；若這張卡已配到，遞補給同品項下一位還能遞補的號碼牌（規則見 lib/order/leftover），
//         退卡的本人也不參與遞補（避免退了又補回給自己）；沒有人能遞補時這張卡成為剩卡
// - 駁回：清除申請，維持原狀
// 核准前呼叫端要先鎖住卡盒（lockBox），與結帳、重新公布配卡依序執行

// 申請剛好已被處理（玩家撤回、另一位管理員先按了），或玩家已結帳
export class ReturnConflict extends Error {}

export type ReturnTicket = {
    id: number
    skuId: number
    ticketNo: number
    isAllocated: boolean
    returnRequestedAt: Date | null
    unitPriceSnapshot: number | null
    order: { boxId: number; userId: string; checkedOutAt: Date | null }
}

export async function reviewReturn(
    tx: Prisma.TransactionClient,
    ticket: ReturnTicket,
    approve: boolean,
    actorUserId: string
): Promise<{ promoted: { id: number; ticketNo: number } | null }> {
    const boxId = ticket.order.boxId

    if (!approve) {
        const updated = await tx.orderCardTicket.updateMany({
            where: { id: ticket.id, status: 'ACTIVE', returnRequestedAt: { not: null } },
            data: { returnRequestedAt: null },
        })
        if (updated.count === 0) throw new ReturnConflict('有申請剛剛已被處理（可能玩家撤回了），請重新整理')
        await tx.auditLog.create({
            data: {
                shopId: await getCurrentShopId(),
                boxId,
                actorUserId,
                targetUserId: ticket.order.userId,
                actionType: 'TICKET_RETURN_REJECT',
                skuId: ticket.skuId,
                ticketIds: [ticket.id],
                beforeVal: { returnRequestedAt: ticket.returnRequestedAt },
            },
        })
        return { promoted: null }
    }

    // 已結帳的帳單不能被退卡改動（正常流程不會發生：退卡審核中不能結帳、結帳後不能申請）
    if (ticket.order.checkedOutAt || ticket.unitPriceSnapshot !== null) {
        throw new ReturnConflict('此玩家已結帳，無法核准退卡，請改為駁回')
    }
    // 條件更新：同時按兩次核准時只有一次會成功；同時重新確認玩家還沒結帳
    const updated = await tx.orderCardTicket.updateMany({
        where: {
            id: ticket.id,
            status: 'ACTIVE',
            returnRequestedAt: { not: null },
            unitPriceSnapshot: null,
            order: { checkedOutAt: null },
        },
        data: { status: 'CANCELLED', cancelledAt: new Date(), isAllocated: false, returnRequestedAt: null },
    })
    if (updated.count === 0) throw new ReturnConflict('有申請剛剛已被處理（可能玩家撤回或已結帳），請重新整理')

    let next: { id: number; ticketNo: number; order: { userId: string } } | null = null
    if (ticket.isAllocated) {
        const returned = (await returnedUsersBySku(tx, boxId, [ticket.skuId])).get(ticket.skuId) ?? new Set<string>()
        returned.add(ticket.order.userId)
        next = (await backfillCandidates(tx, boxId, ticket.skuId, 1, returned))[0] ?? null
        if (next) {
            // 記下配到的時間：分卡分組連結產生後才遞補的卡，列在「後來加的」
            await tx.orderCardTicket.update({ where: { id: next.id }, data: { isAllocated: true, allocatedAt: new Date() } })
        }
    }

    await tx.auditLog.create({
        data: {
            shopId: await getCurrentShopId(),
            boxId,
            actorUserId,
            targetUserId: ticket.order.userId,
            actionType: 'TICKET_RETURN_APPROVE',
            skuId: ticket.skuId,
            ticketIds: next ? [ticket.id, next.id] : [ticket.id],
            beforeVal: { status: 'ACTIVE', isAllocated: ticket.isAllocated },
            afterVal: {
                status: 'CANCELLED',
                promotedTicketId: next?.id ?? null,
                promotedUserId: next?.order.userId ?? null,
            },
        },
    })
    return { promoted: next ? { id: next.id, ticketNo: next.ticketNo } : null }
}

// 交易內查詢審核要用的欄位
export const returnTicketSelect = {
    id: true,
    skuId: true,
    ticketNo: true,
    isAllocated: true,
    returnRequestedAt: true,
    unitPriceSnapshot: true,
    order: { select: { boxId: true, userId: true, checkedOutAt: true } },
} as const
