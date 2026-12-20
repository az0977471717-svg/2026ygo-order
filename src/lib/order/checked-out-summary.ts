// 已結帳的小結（純函式，可測試；畫面在 app/orders/[code]/checked-out-summary.tsx）
// 目前合計 = 結帳時金額 + 已結清的調整（退款為負、補繳為正）；還沒結清的另列，結清後才算進合計
export type SummaryAdjustment = { amount: number; status: string }

export function checkedOutSummary(checkoutTotal: number, adjustments: SummaryAdjustment[]) {
    const closed = adjustments.filter((a) => a.status === 'CLOSED')
    const open = adjustments.filter((a) => a.status === 'OPEN')
    const sum = (list: SummaryAdjustment[], pick: (a: SummaryAdjustment) => boolean) => list.filter(pick).reduce((s, a) => s + a.amount, 0)
    return {
        checkoutTotal,
        closedRefund: sum(closed, (a) => a.amount < 0), // 負數
        closedCharge: sum(closed, (a) => a.amount > 0),
        openRefund: sum(open, (a) => a.amount < 0),
        openCharge: sum(open, (a) => a.amount > 0),
        current: checkoutTotal + sum(closed, () => true),
    }
}
