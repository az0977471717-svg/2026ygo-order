import 'server-only'

import { canPlayerCancelTicket } from '@/lib/box/box-status'
import { isReturnClosed, RETURN_CLOSED_MESSAGE } from '@/lib/returns/return-deadline'

// 玩家申請退卡的條件（只在伺服器端使用）：退卡申請 API（/api/box/[code]/return-requests，單張與多項都走這支）使用，
// 回傳不能申請的原因，可以申請時回傳 null
// - 可以直接取消的（截單前的預購）不用申請，直接取消
// - 截單後到公布配卡前（店長配卡中）不能申請：配卡期間訂單不會變動
// - 已結帳的訂單（包含結帳後買的剩卡）、已鎖定單價的卡都不能申請
// - 過了退卡申請期限（價格定版當天 23:59）不能申請，要請管理員代為退卡
// - 配卡公布後，只有配到的卡才需要退
export const ALLOCATING_RETURN_MESSAGE = '店長正在開盒配卡，公布配卡後才能申請退卡'

type BoxForReturn = Parameters<typeof canPlayerCancelTicket>[1] & { allocatedAt: Date | null; pricesLockedAt: Date | null }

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
    if (ticket.order.checkedOutAt || ticket.unitPriceSnapshot !== null) return '已結帳，無法退卡，如有問題請聯絡店長'
    if (!box.allocatedAt) return ALLOCATING_RETURN_MESSAGE
    if (box.pricesLockedAt && ticket.createdAt >= box.pricesLockedAt) return '定版後購買的剩卡不開放申請退卡，如有問題請聯絡店長'
    if (isReturnClosed(box)) return RETURN_CLOSED_MESSAGE
    if (!ticket.isAllocated) return '這張卡沒有配到，不需要退'
    if (ticket.returnRequestedAt) return '已申請退卡，等待店長審核中'
    return null
}
