// 財務頁「定版後超過 7 天還沒結帳」：依卡盒分組，並產生貼到 LINE 群組的提醒訊息
// 群組訊息只點名暱稱，不放張數、金額（避免公開每個人買多少）；用「還沒按結帳」，系統只是記帳本，不知道有沒有付錢
// 後台畫面另外顯示每人與每盒的張數、金額

export type UnpaidRow = {
    userId: string
    userName: string
    boxCode: string
    boxName: string
    shopRound?: number | null // 群內現貨第幾張訂單（預購沒有）
    wholeBox?: boolean // 整盒預購（只有管理員看得到），跟同一盒的單卡分開一組
    qty: number
    amount: number
    unpricedQty: number // 還沒定價、沒算進 amount 的張數
    supplement: boolean
    pendingReturn: boolean
    days: number
}

export type UnpaidBox = {
    boxCode: string
    wholeBox?: boolean
    boxName: string
    rows: UnpaidRow[]
    qty: number
    amount: number
    unpricedQty: number
    maxDays: number
}

// 不重複的人數（同一個人可能在好幾盒都還沒結帳）
export const countPeople = (rows: { userId: string }[]) => new Set(rows.map((r) => r.userId)).size

// 依卡盒分組：卡盒依最久的天數由多到少，盒內依天數由多到少
export function groupUnpaidByBox(rows: UnpaidRow[]): UnpaidBox[] {
    const map = new Map<string, UnpaidBox>()
    for (const r of rows) {
        const key = r.wholeBox ? `${r.boxCode}#box` : r.boxCode
        const g = map.get(key) ?? { boxCode: r.boxCode, wholeBox: r.wholeBox, boxName: r.boxName, rows: [], qty: 0, amount: 0, unpricedQty: 0, maxDays: 0 }
        g.rows.push(r)
        g.qty += r.qty
        g.amount += r.amount
        g.unpricedQty += r.unpricedQty
        g.maxDays = Math.max(g.maxDays, r.days)
        map.set(key, g)
    }
    const groups = [...map.values()]
    for (const g of groups) g.rows.sort((a, b) => b.days - a.days)
    return groups.sort((a, b) => b.maxDays - a.maxDays)
}

// pending：從沒按過結帳的人；supplement：已結帳、但之後買的剩卡還沒補結帳的人（分開列，避免已結帳的人以為系統出錯）
export function reminderMessage(
    box: { boxCode: string; boxName: string; wholeBox?: boolean },
    names: { pending: string[]; supplement: string[] },
    ordersUrl: string
): string {
    const lines = [`【${box.boxCode} ${box.boxName}】${box.wholeBox ? '已到貨' : '配卡已定版'}，麻煩到系統確認並結帳 🙏`]
    if (names.pending.length > 0) lines.push(`還沒按結帳：${names.pending.join('、')}`)
    if (names.supplement.length > 0) lines.push(`現貨待補結帳：${names.supplement.join('、')}`)
    lines.push(`👉 ${ordersUrl}`)
    return lines.join('\n')
}
