import type { SkuRow } from '@/app/admin/_components/sku-rows'

// 開盒配卡頁的純邏輯（有單元測試）：開出張數草稿、預填標記、公布後調低要填原因、追加開盒的張數解析

// 開出張數草稿：品項 → 輸入框的字（'' = 清空）；沒改過的品項用資料庫的值
export type PulledDrafts = Record<number, string>
// 預填標記草稿：true = 一鍵預填、還沒確認；沒有的品項用資料庫的標記
export type PrefillDrafts = Record<number, boolean>

export const pulledValue = (r: SkuRow, drafts: PulledDrafts) => drafts[r.skuId] ?? (r.pulledQty === null ? '' : String(r.pulledQty))

export const pulledOf = (r: SkuRow, drafts: PulledDrafts) => {
    const v = pulledValue(r, drafts)
    return v === '' ? null : Number(v)
}

export const isPrefilled = (r: SkuRow, prefillDrafts: PrefillDrafts) => prefillDrafts[r.skuId] ?? r.prefilled

// 還沒確認的預填（有填張數的才算）
export const pendingPrefilled = (rows: SkuRow[], drafts: PulledDrafts, prefillDrafts: PrefillDrafts) =>
    rows.filter((r) => isPrefilled(r, prefillDrafts) && pulledOf(r, drafts) !== null)

// 公布配卡後調低（含清空）開出張數的品項；公布前隨時可改
// 其中影響到排隊的群友（還有沒配到的有效號碼牌）的才要填原因，見 reasonRows
export function decreasedRows(rows: SkuRow[], drafts: PulledDrafts, isPublished: boolean) {
    if (!isPublished) return []
    return rows.filter((r) => {
        const next = pulledOf(r, drafts)
        return r.pulledQty !== null && (next === null || next < r.pulledQty)
    })
}

// 調低的品項中要填原因的：這個品項還有群友在排隊（沒配到），他們在「我的訂單」看得到原因；只是剩卡變少的不用填
export const reasonRows = (decreased: SkuRow[]) => decreased.filter((r) => r.demand > r.allocated)

// 開出張數輸入框的字是否不合格（空白 = 清空，算合格）：要是 0 ~ 999 的整數，與後端（/api/admin/boxes/[code]/allocation）一致
export const MAX_PULLED = 999
export function isInvalidPulled(text: string) {
    if (text.trim() === '') return false
    const n = Number(text)
    return !Number.isInteger(n) || n < 0 || n > MAX_PULLED
}
export const hasInvalidPulled = (drafts: PulledDrafts) => Object.values(drafts).some(isInvalidPulled)

// 追加開盒有沒有填了值的草稿（清成空白的不算，不用跳離開提醒）
export const hasAppendDrafts = (addDrafts: PulledDrafts) => Object.values(addDrafts).some((v) => v.trim() !== '')

// ---------- 追加開盒：每一行只填這次新開出幾張（+N） ----------

export const MAX_APPEND = 999

// 這一行有效的追加張數（空白、格式錯誤、0 都算 0）
export function addOf(addDrafts: PulledDrafts, skuId: number) {
    const v = addDrafts[skuId]
    if (v === undefined || v.trim() === '') return 0
    const n = Number(v)
    return Number.isInteger(n) && n > 0 ? n : 0
}

// 要送出的追加項目、是否有格式錯誤（小數、負數、超過上限）、合計張數
export function parseAppendDrafts(addDrafts: PulledDrafts) {
    const items = Object.entries(addDrafts)
        .map(([skuId, v]) => ({ skuId: Number(skuId), add: Number(v) }))
        .filter((i) => Number.isInteger(i.add) && i.add > 0)
    const invalid = Object.values(addDrafts).some((v) => {
        if (v.trim() === '') return false
        const n = Number(v)
        return !Number.isInteger(n) || n < 0 || n > MAX_APPEND
    })
    const total = items.reduce((sum, i) => sum + i.add, 0)
    return { items, invalid, total }
}

// 張數輸入（批次填、批次追加）：0 ~ 999 的整數；min 為最小值（追加至少 1）
export function parseQty(text: string, min = 0) {
    const n = Number(text)
    const valid = text.trim() !== '' && Number.isInteger(n) && n >= min && n <= MAX_APPEND
    return { valid, value: n }
}

// 追加開盒送出前的確認明細：每一項「卡號 稀有度 名稱 原本 → 追加後（+N）」，最多列 limit 項
// 已公布配卡時另估「最多補給排隊群友幾張」：每項取 追加張數、排隊人數（訂購 − 已配到）、可配張數 的最小值
// 已結帳、退過這張卡的群友不會遞補，所以是上限，實際可能較少
export function appendSummary(rows: SkuRow[], items: { skuId: number; add: number }[], isPublished: boolean, limit = 15) {
    const bySku = new Map(rows.map((r) => [r.skuId, r]))
    const lines = items.slice(0, limit).map((i) => {
        const r = bySku.get(i.skuId)
        if (!r) return `#${i.skuId}  +${i.add}`
        const before = r.pulledQty ?? 0
        return `${r.cardNumber} ${r.rarity} ${r.name}  ${before} → ${before + i.add}（+${i.add}）`
    })
    const more = Math.max(0, items.length - limit)
    let promoteMax = 0
    if (isPublished) {
        for (const i of items) {
            const r = bySku.get(i.skuId)
            if (!r) continue
            const waiting = Math.max(0, r.demand - r.allocated)
            const room = Math.max(0, (r.pulledQty ?? 0) + i.add - r.allocated)
            promoteMax += Math.min(i.add, waiting, room)
        }
    }
    return { lines, more, promoteMax }
}

// 公布後調低開出張數時的提醒：開出張數是開盒事實，只用來更正數錯；剩卡壞了、遺失要到露天・庫存扣減（記成剩卡損耗）
export const LOST_HINT = '調低開出張數是更正開盒數錯；如果只是剩卡壞了或遺失，請到「露天・庫存」按扣減，不用改開出張數。'
