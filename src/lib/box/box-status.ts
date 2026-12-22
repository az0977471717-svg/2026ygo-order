// 卡盒的「顯示狀態」：資料庫的 status 搭配預購時間計算而來
// 前台（大廳、預購頁）與後端下單 API 共用，確保判斷一致
// 此檔不可 import prisma，因為瀏覽器端也會使用
//
// 階段：
// - NOT_YET：尚未開放
// - OPEN：預購中（openAt ~ closeAt）
// - CLOSED：已截單、店長配卡中（截單後、配卡公布前）；不能下單、取消或申請退卡，配卡期間訂單不會變動
//   （以前這段是「加購」，2026-12 取消：截單後直接等公布配卡再買剩卡）
// - LEFTOVER：剩卡加購（配卡公布後）；只能買開出有剩的卡，先搶先得，買到即算配到
// - OTHER：其他資料庫狀態（準備中、已結算…），不能下單

// 販售（sales）的狀態與時間；現貨（不開團）沒有預購時間，開團前也可能還沒填
type BoxTiming = {
    status: string
    openAt: string | Date | null
    closeAt: string | Date | null
    allocatedAt?: string | Date | null
    leftoverClosedAt?: string | Date | null // 群內現貨加購關閉的時間
    // 群友端（大廳、卡盒頁）才帶：群內現貨的公布時間（開放中或預約中；沒開、已停止為 null，見 lib/shop/shop-rules playerBoxTiming）
    // 有這個欄位時，預購公布配卡後（或沒有預購，status = 'SHOP'）改看群內現貨：公布時間到了是 LEFTOVER（買現貨）
    shopOpenAt?: string | Date | null
}

// 預購還在進行：開放前、預購中、截單到公布配卡之間
const preorderRunning = (box: BoxTiming) => box.status === 'OPEN' || (box.status === 'ALLOCATING' && !box.allocatedAt)

export type BoxPhase = 'NOT_YET' | 'OPEN' | 'CLOSED' | 'LEFTOVER' | 'OTHER'

export function getBoxPhase(box: BoxTiming, now: Date = new Date()): BoxPhase {
    // 群友端：預購結束後看群內現貨（預約中：沒有預購的盒子算尚未開放；有預購的盒子大廳不顯示）
    if (box.shopOpenAt !== undefined && !preorderRunning(box)) {
        if (box.shopOpenAt && now >= new Date(box.shopOpenAt)) return 'LEFTOVER'
        return box.shopOpenAt && box.status === 'SHOP' ? 'NOT_YET' : 'OTHER'
    }
    if (box.status === 'ALLOCATING') return box.allocatedAt ? 'LEFTOVER' : 'CLOSED'
    if (box.status !== 'OPEN') return 'OTHER'
    // 沒有預購時間不會是開團中（公開時一定要填），保險起見當成其他狀態
    if (!box.openAt || !box.closeAt) return 'OTHER'
    if (now < new Date(box.openAt)) return 'NOT_YET'
    if (now > new Date(box.closeAt)) return 'CLOSED'
    return 'OPEN'
}

// 預購期間（截單前）
export function isPreorderOpen(box: BoxTiming, now: Date = new Date()) {
    return getBoxPhase(box, now) === 'OPEN'
}

// 可以下單：預購，或群友端帶群內現貨時間時開放中的現貨（預購自己的剩卡加購只剩管理員代加，2026-12 改由群內現貨賣）；
// 截單到公布配卡之間不能下單
export function isBoxOrderable(box: BoxTiming, now: Date = new Date(), { byAdmin = false }: { byAdmin?: boolean } = {}) {
    const phase = getBoxPhase(box, now)
    if (phase === 'OPEN') return true
    // 預購自己的剩卡：只剩管理員代加（2c 改到群內現貨後拿掉）；群友端的現貨看群內現貨有沒有停止
    if (phase === 'LEFTOVER') return box.shopOpenAt !== undefined ? byAdmin || !box.leftoverClosedAt : byAdmin
    return false
}

// 截單後才送出的明細就是加購（以前的規則留下的明細；現在截單後不能下單）
export function isAddonTicket(ticket: { createdAt: string | Date }, box: BoxTiming) {
    return !!box.closeAt && new Date(ticket.createdAt) > new Date(box.closeAt)
}

// 玩家可以自己直接取消的明細（未配到為前提，由呼叫端另外檢查）：
// - 預購期間：全部都可以
// - 截單後：都不能自己取消（預購的卡在公布配卡後申請退卡）
export function canPlayerCancelTicket(
    ticket: { createdAt: string | Date },
    box: BoxTiming,
    now: Date = new Date()
) {
    const phase = getBoxPhase(box, now)
    if (phase === 'OPEN') return true
    return false
}

const STATUS_LABELS: Record<string, string> = {
    DRAFT: '準備中',
    ALLOCATING: '配卡中',
    SETTLED: '已結算',
    ARCHIVED: '已結束',
}

// 回傳標籤文字與 Tailwind 顏色樣式；stripe 是同一個狀態的實心色（後台卡盒清單左邊的色條）
// 群內剩卡停售（剩卡可能轉上露天）只在後台標出（forAdmin）；群友那邊一律顯示中性的「已配卡」
export function getBoxStatusBadge(box: BoxTiming, now: Date = new Date(), { forAdmin = false }: { forAdmin?: boolean } = {}) {
    switch (getBoxPhase(box, now)) {
        case 'OPEN':
            return { label: '預購中', className: 'bg-emerald-100 text-emerald-800', stripe: 'bg-emerald-500' }
        case 'CLOSED':
            // 已截單、店長配卡中：後台用紫色跟其他灰色狀態分開；群友那邊灰色
            return forAdmin
                ? { label: '配卡中', className: 'bg-violet-100 text-violet-800', stripe: 'bg-violet-500' }
                : { label: '配卡中', className: 'bg-gray-100 text-gray-700', stripe: 'bg-slate-500' }
        case 'LEFTOVER':
            // 群友端（帶群內現貨時間）：開放中的現貨；預購本身：已公布配卡（現貨改由群內現貨賣，見 lib/shop/shop-rules）
            return box.shopOpenAt !== undefined
                ? { label: '現貨', className: 'bg-orange-100 text-orange-800', stripe: 'bg-orange-500' }
                : { label: '已配卡', className: 'bg-blue-100 text-blue-800', stripe: 'bg-blue-500' }
        case 'NOT_YET':
            return { label: '尚未開放', className: 'bg-sky-100 text-sky-700', stripe: 'bg-sky-500' }
        default:
            // 配卡中（截單後、還沒公布配卡）：後台用紫色跟其他灰色狀態分開；群友那邊維持灰色
            if (box.status === 'ALLOCATING' && forAdmin) {
                return { label: STATUS_LABELS.ALLOCATING, className: 'bg-violet-100 text-violet-800', stripe: 'bg-violet-500' }
            }
            return {
                label: STATUS_LABELS[box.status] ?? box.status,
                className: 'bg-gray-100 text-gray-700',
                stripe: box.status === 'ARCHIVED' ? 'bg-gray-300' : 'bg-slate-500',
            }
    }
}

// ---------- 後台：群友現在看到什麼 ----------
// 狀態標籤是「卡盒階段」，管理員還要記得哪些階段群友看不到；這裡直接講群友端的結果（後台首頁「目前卡盒」面板）
// visible：大廳看得到這盒；orderable：現在能下單
// 規則跟大廳（lib/box/catalog 的 getLobbyBoxes、isNotYetOpen）與下單 API（isBoxOrderable）一致

export type PlayerAccess = { visible: boolean; orderable: boolean; icon: string; text: string }

const fmtTime = (d: string | Date | null) =>
    d === null ? '' : new Date(d).toLocaleString('zh-TW', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })

export function getPlayerAccess(box: BoxTiming, now: Date = new Date()): PlayerAccess {
    switch (getBoxPhase(box, now)) {
        case 'NOT_YET':
            return { visible: false, orderable: false, icon: '🔵', text: `群友還看不到，${fmtTime(box.openAt)} 自動開放` }
        case 'OPEN':
            return { visible: true, orderable: true, icon: '🟢', text: `群友可以預購，${fmtTime(box.closeAt)} 截單` }
        case 'CLOSED':
            return { visible: true, orderable: false, icon: '🟣', text: '已截單：群友看得到，但不能下單、取消或申請退卡；公布配卡、定版後可以開群內現貨' }
        case 'LEFTOVER':
            return { visible: false, orderable: false, icon: '🔵', text: '已公布配卡：群友在「我的訂單」看配卡、退卡、結帳；剩下的卡到「庫存」頁開群內現貨賣' }
    }
    if (box.status === 'DRAFT') return { visible: false, orderable: false, icon: '⚪', text: '群友看不到：還沒公開' }
    if (box.status === 'ALLOCATING')
        return { visible: true, orderable: false, icon: '🟣', text: '群友看得到但不能下單，公布配卡、定版後可以開群內現貨' }
    if (box.status === 'ARCHIVED') return { visible: false, orderable: false, icon: '⚪', text: '預購已結束，大廳不顯示（群友仍可看訂單、結帳）' }
    return { visible: false, orderable: false, icon: '⚪', text: '群友看不到、不能下單' }
}

// ---------- 尚未開放的卡盒前台不顯示 ----------
// 大廳不列出、卡盒頁不顯示卡表，開放時間一到自動出現（避免群友以為下單壞了）

export const isNotYetOpen = (box: BoxTiming, now: Date = new Date()) => getBoxPhase(box, now) === 'NOT_YET'

// 距離最近一次「依時間換階段」還有幾毫秒（頁面設計時器、快取過期時間，時間到重新判斷）：
// - 尚未開放 → 預購中：開放時間
// - 預購中 → 已截單（配卡中）：截單時間（剛好在截單時間還算預購中，所以多等 1 毫秒）
// 沒有會依時間換階段的卡盒回傳 null
// 最長回傳 24 小時：setTimeout 上限約 24.8 天，太遠的時間到時再重算一次即可
export const MAX_PHASE_WAIT_MS = 24 * 60 * 60 * 1000
export function msUntilNextPhaseChange(boxes: BoxTiming[], now: Date = new Date()): number | null {
    let next: number | null = null
    for (const box of boxes) {
        const phase = getBoxPhase(box, now)
        // 群內現貨預約中：公布時間到時換成可以買現貨
        const shopAt = box.shopOpenAt && phase !== 'LEFTOVER' && !preorderRunning(box) ? new Date(box.shopOpenAt).getTime() : null
        const at =
            shopAt !== null
                ? shopAt
                : phase === 'NOT_YET' && box.openAt
                ? new Date(box.openAt).getTime()
                : phase === 'OPEN' && box.closeAt
                  ? new Date(box.closeAt).getTime() + 1
                  : null
        if (at === null) continue
        const ms = at - now.getTime()
        if (next === null || ms < next) next = ms
    }
    return next === null ? null : Math.min(next, MAX_PHASE_WAIT_MS)
}
