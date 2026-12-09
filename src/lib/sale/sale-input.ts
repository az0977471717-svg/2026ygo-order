// 建立販售（選卡盒精靈最後一步）的參數驗證；純函式，見 sale-input.test.ts
// - 開團賣單卡 { kind: 'PREORDER', openAt, closeAt, skuIds, publish? }：時間為含時區的 ISO 字串，截單要晚於開放與現在，至少勾一個品項
// - 直接上露天 { kind: 'STOCK', items: [{ skuId, qty }] }：qty 為 0 ~ 999 的整數，至少一個品項有張數
export const MAX_STOCK_QTY = 999
const MAX_SKUS = 5000

export type SaleInput =
    | { kind: 'PREORDER'; openAt: Date; closeAt: Date; skuIds: number[]; publish: boolean }
    | { kind: 'STOCK'; items: { skuId: number; qty: number }[] }

const isId = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v > 0

export function parseSaleInput(body: unknown, now: Date): { input: SaleInput } | { error: string } {
    const b = (body ?? {}) as Record<string, unknown>
    if (b.kind === 'PREORDER') {
        const openAt = new Date(String(b.openAt ?? ''))
        const closeAt = new Date(String(b.closeAt ?? ''))
        if (Number.isNaN(openAt.getTime()) || Number.isNaN(closeAt.getTime())) return { error: '請填寫開放與截單時間' }
        if (openAt >= closeAt) return { error: '截單時間必須晚於開放時間' }
        if (closeAt <= now) return { error: '截單時間已經過了，請重新選擇' }
        if (!Array.isArray(b.skuIds) || !b.skuIds.every(isId)) return { error: '品項格式錯誤' }
        const skuIds = [...new Set(b.skuIds as number[])]
        if (skuIds.length === 0) return { error: '請至少選一張要賣的卡' }
        if (skuIds.length > MAX_SKUS) return { error: '品項太多' }
        return { input: { kind: 'PREORDER', openAt, closeAt, skuIds, publish: b.publish === true } }
    }
    if (b.kind === 'STOCK') {
        if (!Array.isArray(b.items) || b.items.length > MAX_SKUS) return { error: '品項格式錯誤' }
        const qtyOf = new Map<number, number>()
        for (const raw of b.items as unknown[]) {
            const item = (raw ?? {}) as Record<string, unknown>
            if (!isId(item.skuId)) return { error: '品項格式錯誤' }
            const qty = item.qty
            if (typeof qty !== 'number' || !Number.isInteger(qty) || qty < 0 || qty > MAX_STOCK_QTY) {
                return { error: `張數需為 0 ~ ${MAX_STOCK_QTY} 的整數` }
            }
            if (qtyOf.has(item.skuId)) return { error: '同一個品項重複了' }
            qtyOf.set(item.skuId, qty)
        }
        const items = [...qtyOf].map(([skuId, qty]) => ({ skuId, qty }))
        if (!items.some((i) => i.qty > 0)) return { error: '請至少填一個品項的張數' }
        return { input: { kind: 'STOCK', items } }
    }
    return { error: '請選擇要開團還是直接上露天' }
}
