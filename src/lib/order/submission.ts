// 下單冪等鍵（純函式，前後端與測試共用）
// 前端每次送出帶一個隨機 key（submissionKey），網路斷線、回應沒收到而重送時沿用同一個；
// 伺服器同一個 key 只建立一次號碼牌，重送直接回傳第一次的結果（lib/order/place-order、order_submissions）

import type { OrderItem } from './order-items'

// 前端產生的 key：crypto.randomUUID()，伺服器只接受這種長度與字元，避免塞入奇怪的字串
const KEY_PATTERN = /^[A-Za-z0-9-]{16,64}$/

// 沒帶 key（舊版頁面還開著）回傳 null：照舊下單、不做重送保護；格式錯回傳 undefined
export function parseSubmissionKey(raw: unknown): string | null | undefined {
    if (raw === undefined || raw === null || raw === '') return null
    return typeof raw === 'string' && KEY_PATTERN.test(raw) ? raw : undefined
}

// 品項內容的標準寫法：同一品項合併張數、依 skuId 排序；用來確認重送的內容與第一次相同
export function submissionItemsKey(items: OrderItem[]): string {
    const qtyBySku = new Map<number, number>()
    for (const { skuId, qty } of items) qtyBySku.set(skuId, (qtyBySku.get(skuId) ?? 0) + qty)
    return [...qtyBySku]
        .filter(([, qty]) => qty > 0)
        .sort(([a], [b]) => a - b)
        .map(([skuId, qty]) => `${skuId}:${qty}`)
        .join(',')
}

// randomUUID 只在 HTTPS / localhost 可用；手機用區網 IP 連本機 dev server（http）時改用 getRandomValues
export function newSubmissionKey(): string {
    if (typeof crypto.randomUUID === 'function') return crypto.randomUUID()
    return Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('')
}
