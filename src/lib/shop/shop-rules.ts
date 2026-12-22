// 群內現貨（sales.kind = SHOP）的規則（純函式，有單元測試；資料由路由從資料庫讀出來再交給這裡）
//
// - 一盒最多一個群內現貨，不設期限、不封存；狀態：
//   準備中（DRAFT）→ 開放中（status OPEN、公布時間 open_at 已到）⇄ 已停止（leftover_closed_at 有值）
//   公布時間還沒到 = 預約中（群友看不到、不能下單）
// - 有預購的盒子：預購要公布配卡、價格定版後才能開（退卡期限到定版當天、現貨價預設沿用群友價，定版後才算數）
//   預購還沒公布配卡（預購中、截單、配卡中）時不能開：同一張卡預購與現貨並存是第 3 步
//   預購封存後照常可以開
// - 沒有預購的盒子（周邊、直接開盒）：隨時能開
// - 現貨價：品項上的 shop_price；沒填沿用預購的群友價；兩個都沒有就不賣

export type ShopState = 'DRAFT' | 'SCHEDULED' | 'OPEN' | 'STOPPED'

export type ShopSale = { status: string; openAt: Date | null; leftoverClosedAt: Date | null }
export type PreorderFacts = { status: string; allocatedAt: Date | null; pricesLockedAt: Date | null } | null

export function shopState(s: ShopSale | null, now = new Date()): ShopState {
    if (!s || s.status === 'DRAFT' || !s.openAt) return 'DRAFT'
    if (s.leftoverClosedAt) return 'STOPPED'
    return s.openAt > now ? 'SCHEDULED' : 'OPEN'
}

export const SHOP_STATE_LABELS: Record<ShopState, string> = { DRAFT: '準備中', SCHEDULED: '預約公布', OPEN: '開放中', STOPPED: '已停止' }

// 能不能開（公布或預約）群內現貨；不能時回傳原因
export function shopOpenBlock(preorder: PreorderFacts): string | null {
    if (!preorder || preorder.status === 'ARCHIVED') return null
    if (!preorder.allocatedAt) return '這盒的預購還沒公布配卡，公布配卡、價格定版後才能開群內現貨'
    if (!preorder.pricesLockedAt) return '預購價格定版後才能開群內現貨（現貨價預設沿用群友價）'
    return null
}

// 預約公布最多排到幾天後
export const MAX_SCHEDULE_DAYS = 60

// 公布時間：null = 現在；預約要在未來、不超過 60 天
export function parseOpenAt(raw: unknown, now = new Date()): { ok: true; openAt: Date } | { ok: false; error: string } {
    if (raw === null || raw === undefined || raw === '') return { ok: true, openAt: now }
    const at = new Date(String(raw))
    if (Number.isNaN(at.getTime())) return { ok: false, error: '公布時間格式不對' }
    if (at <= now) return { ok: true, openAt: now }
    if (at.getTime() - now.getTime() > MAX_SCHEDULE_DAYS * 86400000) return { ok: false, error: `預約公布最多排到 ${MAX_SCHEDULE_DAYS} 天後` }
    return { ok: true, openAt: at }
}

// 群友下單看到的價格
export const shopPriceOf = (shopPrice: number | null, groupPrice: number | null) => shopPrice ?? groupPrice

export const MAX_SHOP_PRICE = 999999

// 設定現貨價：null = 清掉（沿用群友價）；其他要是 0 ~ 999999 的整數
export function parseShopPrice(raw: unknown): { ok: true; value: number | null } | { ok: false } {
    if (raw === null || raw === '') return { ok: true, value: null }
    const n = Number(raw)
    return Number.isInteger(n) && n >= 0 && n <= MAX_SHOP_PRICE ? { ok: true, value: n } : { ok: false }
}
