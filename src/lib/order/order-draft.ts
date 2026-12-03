// 卡盒頁「選到一半、還沒送出」的卡（純函式，瀏覽器與測試共用）
// 存在 localStorage：在 LINE 裡切去回訊息、iPhone 把 Safari 分頁重新載入、不小心關掉頁面時，
// 重新打開同一盒自動帶回來，不用重選
// - 跟「送出沒收到回應」（submission.ts 的 PendingSubmission，存在 sessionStorage）分開：那個帶冪等鍵、優先還原
// - phase：存的時候是預購 / 加購 / 剩卡加購；階段變了就不還原（例如預購選的卡不該變成剩卡加購）
// - 只保留 1 天：太久以前的選擇多半不要了

export type OrderDraft = { qtyMap: Record<number, number>; phase: string; savedAt: number }

export const DRAFT_TTL_MS = 24 * 60 * 60 * 1000

export const draftStorageKey = (boxCode: string) => `order-draft:${boxCode}`

// 要存的內容；沒選任何卡回傳 null（呼叫端刪除）
export function buildDraft(qtyMap: Record<number, number>, phase: string, now: number = Date.now()): OrderDraft | null {
    const kept = Object.fromEntries(Object.entries(qtyMap).filter(([, q]) => Number.isInteger(q) && q > 0))
    if (Object.keys(kept).length === 0) return null
    return { qtyMap: kept, phase, savedAt: now }
}

// 讀回來的內容可能被改過或是舊格式：格式不對、過期、階段不同、沒有選卡都當作沒有
// maxOf：每個品項現在最多能選幾張（不在卡表、剩卡沒了、尚未定價的是 0），超過的調低、0 的拿掉
export function restoreDraft(
    raw: string | null,
    phase: string,
    maxOf: (skuId: number) => number,
    now: number = Date.now()
): Record<number, number> | null {
    if (!raw) return null
    try {
        const d = JSON.parse(raw)
        if (d?.phase !== phase) return null
        if (typeof d.savedAt !== 'number' || now - d.savedAt > DRAFT_TTL_MS || d.savedAt > now + 60_000) return null
        if (!d.qtyMap || typeof d.qtyMap !== 'object') return null
        const qtyMap: Record<number, number> = {}
        for (const [key, qty] of Object.entries(d.qtyMap)) {
            const skuId = Number(key)
            if (!Number.isInteger(skuId) || !Number.isInteger(qty) || (qty as number) <= 0) continue
            const q = Math.min(qty as number, maxOf(skuId))
            if (q > 0) qtyMap[skuId] = q
        }
        return Object.keys(qtyMap).length > 0 ? qtyMap : null
    } catch {
        return null
    }
}
