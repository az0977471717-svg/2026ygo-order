// 露天上架「手上張數」的儲存規則（純函式，api/admin/boxes/[code]/ruten setQty 使用）
// 前台送「載入時的張數（from）→ 改成幾張（to）」，伺服器把差額套在「目前」的張數上：
// 兩個人同時從 3 按 − 存成 2，各是 −1，結果是 1（不會因為都送 2 而少扣一張）
// - 沒帶 from（舊版頁面）：照舊直接設成 to
// - 套用後小於 0 或超過上限：整批不存，請重新整理
// - 目前張數和 from 不同（有人剛改過）：照樣套用差額，回報這幾項讓畫面提示

export type StockQtyInput = { skuId: number; from: number | null; to: number }
export type StockQtyBefore = { skuId: number; qty: number }

export type StockQtyPlan =
    | { ok: true; next: { skuId: number; qty: number; delta: number }[]; concurrent: { skuId: number; qty: number }[] }
    | { ok: false; skuIds: number[] }

export function planStockQty(items: StockQtyInput[], before: StockQtyBefore[], max: number): StockQtyPlan {
    const current = new Map(before.map((b) => [b.skuId, b.qty]))
    const next: { skuId: number; qty: number; delta: number }[] = []
    const concurrent: { skuId: number; qty: number }[] = []
    const bad: number[] = []
    for (const i of items) {
        const now = current.get(i.skuId) ?? 0
        const qty = i.from === null ? i.to : now + (i.to - i.from)
        if (qty < 0 || qty > max) {
            bad.push(i.skuId)
            continue
        }
        if (i.from !== null && now !== i.from) concurrent.push({ skuId: i.skuId, qty })
        next.push({ skuId: i.skuId, qty, delta: qty - now })
    }
    return bad.length > 0 ? { ok: false, skuIds: bad } : { ok: true, next, concurrent }
}
