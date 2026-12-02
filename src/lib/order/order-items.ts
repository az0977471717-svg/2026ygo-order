// 下單品項的格式規則（純函式，可測試；下單流程在 place-order.ts）

export const MAX_QTY_PER_SKU = 99

export type OrderItem = { skuId: number; qty: number }

// 品項格式驗證：回傳 { items } 或 { error }；張數 0 的略過
// 同一品項出現多次時合併張數再檢查：否則剩卡逐筆比對會被拆開送出繞過（剩 1 張送兩筆各 1 張 → 超賣）
export function parseOrderItems(items: unknown): { items: OrderItem[] } | { error: string } {
    if (!Array.isArray(items)) return { error: '缺少必要參數或格式錯誤' }
    const qtyBySku = new Map<number, number>()
    for (const item of items) {
        const skuId = Number(item?.skuId)
        const qty = Number(item?.qty)
        if (!Number.isInteger(skuId) || !Number.isInteger(qty) || qty < 0 || qty > MAX_QTY_PER_SKU) {
            return { error: `品項格式錯誤，每個品項張數需為 0 ~ ${MAX_QTY_PER_SKU} 的整數` }
        }
        if (qty > 0) qtyBySku.set(skuId, (qtyBySku.get(skuId) ?? 0) + qty)
    }
    if ([...qtyBySku.values()].some((qty) => qty > MAX_QTY_PER_SKU)) {
        return { error: `品項格式錯誤，每個品項張數需為 0 ~ ${MAX_QTY_PER_SKU} 的整數` }
    }
    const result = [...qtyBySku].map(([skuId, qty]) => ({ skuId, qty }))
    if (result.length === 0) return { error: '請至少選擇一張卡' }
    return { items: result }
}
