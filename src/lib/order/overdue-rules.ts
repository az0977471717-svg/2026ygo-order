// 放太久沒處理的提醒（後台首頁、財務頁）：只顯示資訊，不判逾期、不擋任何操作
// - 還沒結帳：價格定版後就能結帳；超過 STALE_DAYS 天還有配到的卡沒結帳（包含結帳後買的剩卡還沒補結帳）
//   系統只知道群友有沒有按「結帳」（確認金額），實際有沒有付錢在系統外處理
// - 退款 / 補收：開立後超過 STALE_DAYS 天還沒結清
// 此檔不可 import prisma（有單元測試）；查詢在 lib/order/overdue

export const STALE_DAYS = 7

const DAY_MS = 24 * 60 * 60 * 1000

// 經過幾天（滿 24 小時算一天）
export function daysSince(from: string | Date, now: Date = new Date()) {
    return Math.max(0, Math.floor((now.getTime() - new Date(from).getTime()) / DAY_MS))
}

// 一張卡從什麼時候起可以結帳：定版之後；定版後才買的剩卡從買的時候起算
export function payableSince(pricesLockedAt: string | Date, ticketCreatedAt: string | Date) {
    const locked = new Date(pricesLockedAt)
    const created = new Date(ticketCreatedAt)
    return created > locked ? created : locked
}

// 一位群友在一盒裡，最早可以結帳、但還沒結帳的時間（沒有待結帳的卡回傳 null）
export function earliestPayable(pricesLockedAt: string | Date, unpaidTicketCreatedAts: (string | Date)[]) {
    if (unpaidTicketCreatedAts.length === 0) return null
    return unpaidTicketCreatedAts.map((c) => payableSince(pricesLockedAt, c)).reduce((a, b) => (b < a ? b : a))
}
