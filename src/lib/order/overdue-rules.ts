// 放太久沒處理的提醒（後台首頁、財務頁）：只顯示資訊，不判逾期、不擋任何操作
// - 還沒結帳：價格定版、配到卡後就能結帳；超過 STALE_DAYS 天還有配到的卡沒結帳（包含結帳後買的剩卡還沒補結帳）
//   從「定版」與「配到」較晚的時間起算：遞補來的卡、定版後買的剩卡不會一配到就被當成拖很久
//   系統只知道群友有沒有按「結帳」（確認金額），實際有沒有付錢在系統外處理
// - 退款 / 補收：開立後超過 STALE_DAYS 天還沒結清
// 此檔不可 import prisma（有單元測試）；查詢在 lib/order/overdue

export const STALE_DAYS = 7

const DAY_MS = 24 * 60 * 60 * 1000

// 「放太久」的分界時間：在這之前（含）開始的就算超過 STALE_DAYS 天
// 資料庫直接用這個時間篩選（lib/order/overdue），結果跟 daysSince(from) >= STALE_DAYS 一致
export function staleCutoff(now: Date = new Date()) {
    return new Date(now.getTime() - STALE_DAYS * DAY_MS)
}

// 經過幾天（滿 24 小時算一天）
export function daysSince(from: string | Date, now: Date = new Date()) {
    return Math.max(0, Math.floor((now.getTime() - new Date(from).getTime()) / DAY_MS))
}

// 一張卡從什麼時候起可以結帳：定版、而且配到之後（取兩者較晚的）
// 配到的時間：公布配卡、遞補、買剩卡 / 代加；舊資料沒有記錄時由呼叫端改用下單時間
export function payableSince(pricesLockedAt: string | Date, allocatedAt: string | Date) {
    const locked = new Date(pricesLockedAt)
    const allocated = new Date(allocatedAt)
    return allocated > locked ? allocated : locked
}

// 一位群友在一盒裡，最早可以結帳、但還沒結帳的時間（沒有待結帳的卡回傳 null）
export function earliestPayable(pricesLockedAt: string | Date, unpaidAllocatedAts: (string | Date)[]) {
    if (unpaidAllocatedAts.length === 0) return null
    return unpaidAllocatedAts.map((c) => payableSince(pricesLockedAt, c)).reduce((a, b) => (b < a ? b : a))
}
