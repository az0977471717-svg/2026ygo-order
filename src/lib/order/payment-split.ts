// 帳單頁「確認收款」的金額口徑（純邏輯，有單元測試）
// 確認收款只涵蓋第一次結帳的金額（orders.checkout_total）；結帳後買的剩卡另記補收（order_adjustments），在財務頁確認
// total：這位群友目前配到的卡的總額（含剩卡）；兩者的差額就是剩卡部分

export type PaymentAmounts = { checkoutTotal: number | null; total: number }

// confirm：確認收款涵蓋的金額；leftover：不在這裡確認、走補收的剩卡金額（沒有就是 0）
export function paymentSplit(p: PaymentAmounts) {
    const confirm = p.checkoutTotal ?? 0
    return { confirm, leftover: Math.max(0, p.total - confirm) }
}

// 一群人確認收款涵蓋的金額合計（待確認區、已收款區的標題都用這個口徑）
export const confirmTotalOf = (list: PaymentAmounts[]) => list.reduce((sum, p) => sum + paymentSplit(p).confirm, 0)

// 有剩卡走補收時的說明（列上小字、確認視窗共用）；沒有剩卡回傳 null
export function leftoverNote(p: PaymentAmounts, format: (n: number) => string) {
    const { confirm, leftover } = paymentSplit(p)
    return leftover > 0 ? `確認收款只含首次結帳 ${format(confirm)}；剩卡 ${format(leftover)} 為補收，在財務頁確認` : null
}
