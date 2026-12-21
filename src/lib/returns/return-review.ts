import 'server-only'

import { getCurrentShopId } from '@/lib/core/shop'
import type { Prisma } from '@/generated/prisma/client'
import { backfillCandidates, returnedUsersBySku } from '@/lib/order/leftover'
import { isOverAllocated } from '@/lib/order/leftover-math'
import { UserFacingError } from '@/lib/core/user-facing-error'

// 管理員審核退卡申請（只在伺服器端、交易內使用）：退卡申請頁依玩家 / 品項批次審核（/api/admin/boxes/[code]/returns）
// - 核准：該卡改為 CANCELLED；若這張卡已配到，遞補給同品項下一位還能遞補的號碼牌（規則見 lib/order/leftover），
//         退卡的本人也不參與遞補（避免退了又補回給自己）；沒有人能遞補時這張卡成為剩卡
// - 駁回：清除申請，維持原狀
// 核准前呼叫端要先鎖住卡盒（lockBox），與結帳、重新公布配卡依序執行

// 申請剛好已被處理（玩家撤回、另一位管理員先按了），或玩家已結帳
export class ReturnConflict extends UserFacingError {}

export type ReturnTicket = {
    id: number
    skuId: number
    ticketNo: number
    isAllocated: boolean
    returnRequestedAt: Date | null
    unitPriceSnapshot: number | null
    // saleId：販售 id；sale.boxId：卡盒 id（操作紀錄兩個都記）
    order: { saleId: number; userId: string; checkedOutAt: Date | null; sale: { boxId: number } }
}

export async function reviewReturn(
    tx: Prisma.TransactionClient,
    ticket: ReturnTicket,
    approve: boolean,
    actorUserId: string
): Promise<{ promoted: { id: number; ticketNo: number } | null; overfilled: boolean }> {
    const saleId = ticket.order.saleId
    const boxId = ticket.order.sale.boxId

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
                saleId,
                actorUserId,
                targetUserId: ticket.order.userId,
                actionType: 'TICKET_RETURN_REJECT',
                skuId: ticket.skuId,
                ticketIds: [ticket.id],
                beforeVal: { returnRequestedAt: ticket.returnRequestedAt },
            },
        })
        return { promoted: null, overfilled: false }
    }

    // 已結帳的帳單不能被退卡改動（正常流程不會發生：退卡審核中不能結帳、結帳後不能申請）
    if (ticket.order.checkedOutAt || ticket.unitPriceSnapshot !== null) {
        throw new ReturnConflict('此玩家已結帳，無法核准退卡，請改為駁回')
    }
    const { next, overfilled } = await cancelTicket(tx, ticket, { fromRequest: true, backfill: true })
    await tx.auditLog.create({
        data: {
            shopId: await getCurrentShopId(),
            boxId,
            saleId,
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
    return { promoted: next ? { id: next.id, ticketNo: next.ticketNo } : null, overfilled }
}

// 管理員代為退卡（群友沒有申請，例如過了退卡申請期限後在 LINE 上告知、管理員同意）
// - backfill = true：與核准退卡相同，遞補給同品項下一位還能遞補的號碼牌，沒人能遞補就成為剩卡
// - backfill = false：不遞補，這張卡直接成為剩卡（群內剩卡加購、露天導出；計算見 lib/order/leftover-math）
// - 已結帳的卡不能退（會牽涉退款，請改用退款 / 補收）；有審核中申請的卡請直接審核
// 操作紀錄 TICKET_RETURN_BY_ADMIN 記下原因與是否遞補；退的人之後不會再遞補到這個品項（同核准退卡）
// 呼叫前要先鎖住卡盒（lockBox）
export async function adminReturn(
    tx: Prisma.TransactionClient,
    ticket: ReturnTicket,
    { backfill, reason, actorUserId }: { backfill: boolean; reason: string; actorUserId: string }
): Promise<{ promoted: { id: number; ticketNo: number } | null; overfilled: boolean }> {
    if (ticket.unitPriceSnapshot !== null) {
        throw new ReturnConflict('這張卡已結帳鎖定，無法退卡；要退的話請改開一筆退款')
    }
    if (ticket.returnRequestedAt) throw new ReturnConflict('有卡片已在審核中的退卡申請裡，請直接在上方審核')
    const { next, overfilled } = await cancelTicket(tx, ticket, { fromRequest: false, backfill })
    await tx.auditLog.create({
        data: {
            shopId: await getCurrentShopId(),
            boxId: ticket.order.sale.boxId,
            saleId: ticket.order.saleId,
            actorUserId,
            targetUserId: ticket.order.userId,
            actionType: 'TICKET_RETURN_BY_ADMIN',
            skuId: ticket.skuId,
            ticketIds: next ? [ticket.id, next.id] : [ticket.id],
            beforeVal: { status: 'ACTIVE', isAllocated: ticket.isAllocated },
            afterVal: {
                status: 'CANCELLED',
                backfill,
                overfilled,
                reason,
                promotedTicketId: next?.id ?? null,
                promotedUserId: next?.order.userId ?? null,
            },
        },
    })
    return { promoted: next ? { id: next.id, ticketNo: next.ticketNo } : null, overfilled }
}

// 把卡改為 CANCELLED；已配到而且要遞補時，補給同品項下一位還能遞補的號碼牌（退的本人除外），回傳補到的號碼牌
// fromRequest：核准申請時要求「還在申請中」；代為退卡時要求「沒有申請」
// 條件更新：同時按兩次只有一次會成功；同時重新確認玩家還沒結帳
async function cancelTicket(tx: Prisma.TransactionClient, ticket: ReturnTicket, { fromRequest, backfill }: { fromRequest: boolean; backfill: boolean }) {
    const saleId = ticket.order.saleId
    const updated = await tx.orderCardTicket.updateMany({
        where: {
            id: ticket.id,
            status: 'ACTIVE',
            returnRequestedAt: fromRequest ? { not: null } : null,
            unitPriceSnapshot: null,
            ...(fromRequest ? { order: { checkedOutAt: null } } : {}),
        },
        data: { status: 'CANCELLED', cancelledAt: new Date(), isAllocated: false, returnRequestedAt: null },
    })
    if (updated.count === 0) {
        throw new ReturnConflict(fromRequest ? '有申請剛剛已被處理（可能玩家撤回或已結帳），請重新整理' : '有卡片狀態剛剛變了（可能已退、已結帳或剛申請退卡），請重新整理')
    }

    if (!ticket.isAllocated) return { next: null, overfilled: false }
    // 超配（配到的人比開出張數多）：退掉的卡只是補回缺口，不遞補、也不算剩卡
    const item = await tx.saleItem.findUnique({ where: { saleId_skuId: { saleId, skuId: ticket.skuId } }, select: { pulledQty: true } })
    const allocatedAfter = await tx.orderCardTicket.count({ where: { skuId: ticket.skuId, status: 'ACTIVE', isAllocated: true, order: { saleId } } })
    if (isOverAllocated({ pulled: item?.pulledQty ?? null, allocatedAfter })) return { next: null, overfilled: true }
    if (!backfill) return { next: null, overfilled: false }
    const returned = (await returnedUsersBySku(tx, saleId, [ticket.skuId])).get(ticket.skuId) ?? new Set<string>()
    returned.add(ticket.order.userId)
    const next = (await backfillCandidates(tx, saleId, ticket.skuId, 1, returned))[0] ?? null
    if (next) {
        // 記下配到的時間：分卡分組連結產生後才遞補的卡，列在「後來加的」
        await tx.orderCardTicket.update({ where: { id: next.id }, data: { isAllocated: true, allocatedAt: new Date() } })
    }
    return { next, overfilled: false }
}

// 交易內查詢審核要用的欄位
export const returnTicketSelect = {
    id: true,
    skuId: true,
    ticketNo: true,
    isAllocated: true,
    returnRequestedAt: true,
    unitPriceSnapshot: true,
    order: { select: { saleId: true, userId: true, checkedOutAt: true, sale: { select: { boxId: true } } } },
} as const
