import 'server-only'

import { canPlayerCancelTicket } from '@/lib/box/box-status'

// 玩家申請退卡的條件（只在伺服器端使用）：單張申請（/api/tickets/[id]/return）與
// 多項一次申請（/api/box/[code]/return-requests）共用，回傳不能申請的原因，可以申請時回傳 null
// - 可以直接取消的（截單前的預購、加購期間的加購）不用申請，直接取消
// - 已結帳的訂單（包含結帳後買的剩卡）、已鎖定單價的卡都不能申請
// - 配卡公布後，只有配到的卡才需要退
type BoxForReturn = Parameters<typeof canPlayerCancelTicket>[1] & { allocatedAt: Date | null }

export function returnRequestBlocker(
    ticket: {
        createdAt: Date
        isAllocated: boolean
        returnRequestedAt: Date | null
        unitPriceSnapshot: number | null
        order: { checkedOutAt: Date | null }
    },
    box: BoxForReturn
): string | null {
    if (!ticket.isAllocated && canPlayerCancelTicket(ticket, box)) return '這張卡可以直接取消，不用申請退卡'
    if (ticket.order.checkedOutAt || ticket.unitPriceSnapshot !== null) return '已結帳，無法退卡，如有問題請聯絡管理員'
    if (box.allocatedAt && !ticket.isAllocated) return '這張卡沒有配到，不需要退'
    if (ticket.returnRequestedAt) return '已申請退卡，等待管理員審核中'
    return null
}
