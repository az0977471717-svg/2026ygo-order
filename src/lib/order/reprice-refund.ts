// 定版後「修正價格（CORRECTION）」的單筆訂單退款計算（純函式，方便單元測試）
// - 只針對結帳快照單價高於新價（snapshot > newPrice）的卡計算退款，避免同訂單曾用較低價結帳的卡倒扣高價卡應退款
// - 扣掉先前已記錄的 PRICE_CHANGE 退款，且每張卡計算基準不超過改價前的價格（行情調整降掉的那段不補退）
export function computeRepriceRefund({
    snapshots,
    priceBefore,
    newPrice,
    priorRefunded,
}: {
    snapshots: number[]
    priceBefore: number | null
    newPrice: number
    priorRefunded: number
}): number {
    const eligible = snapshots.filter((s) => s > newPrice)
    if (eligible.length === 0) return 0
    const eligibleTotal = eligible.reduce((sum, s) => sum + s, 0)
    const cap = priceBefore === null ? Infinity : priceBefore * eligible.length
    const basis = Math.min(eligibleTotal - priorRefunded, cap)
    return Math.max(0, basis - newPrice * eligible.length)
}
