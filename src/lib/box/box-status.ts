// 卡盒的「顯示狀態」：資料庫的 status 搭配預購時間計算而來
// 前台（大廳、預購頁）與後端下單 API 共用，確保判斷一致
// 此檔不可 import prisma，因為瀏覽器端也會使用
//
// 階段：
// - NOT_YET：尚未開放
// - OPEN：預購中（openAt ~ closeAt）
// - ADDON：加購中（截單後、配卡公布前）；下單方式與預購相同，號碼牌接續該盒預購往後排
// - LEFTOVER：剩卡加購（配卡公布後）；只能買開出有剩的卡，先搶先得，買到即算配到
// - OTHER：其他資料庫狀態（準備中、已結算…），不能下單

type BoxTiming = {
    status: string
    openAt: string | Date
    closeAt: string | Date
    allocatedAt?: string | Date | null
    leftoverClosedAt?: string | Date | null // 群內剩卡加購關閉的時間
}

export type BoxPhase = 'NOT_YET' | 'OPEN' | 'ADDON' | 'LEFTOVER' | 'OTHER'

export function getBoxPhase(box: BoxTiming, now: Date = new Date()): BoxPhase {
    if (box.status === 'ALLOCATING' && box.allocatedAt) return 'LEFTOVER'
    if (box.status !== 'OPEN') return 'OTHER'
    if (now < new Date(box.openAt)) return 'NOT_YET'
    if (now > new Date(box.closeAt)) return 'ADDON'
    return 'OPEN'
}

// 預購期間（截單前）
export function isPreorderOpen(box: BoxTiming, now: Date = new Date()) {
    return getBoxPhase(box, now) === 'OPEN'
}

// 可以下單：預購、加購或剩卡加購期間（剩卡加購另外受剩餘張數限制）
export function isBoxOrderable(box: BoxTiming, now: Date = new Date()) {
    const phase = getBoxPhase(box, now)
    return phase === 'OPEN' || phase === 'ADDON' || phase === 'LEFTOVER'
}

// 截單後才送出的明細就是加購
export function isAddonTicket(ticket: { createdAt: string | Date }, box: BoxTiming) {
    return new Date(ticket.createdAt) > new Date(box.closeAt)
}

// 玩家可以自己直接取消的明細（未配到為前提，由呼叫端另外檢查）：
// - 預購期間：全部都可以
// - 加購期間：只有加購的明細可以；截單前的預購明細要申請退卡
export function canPlayerCancelTicket(
    ticket: { createdAt: string | Date },
    box: BoxTiming,
    now: Date = new Date()
) {
    const phase = getBoxPhase(box, now)
    if (phase === 'OPEN') return true
    if (phase === 'ADDON') return isAddonTicket(ticket, box)
    return false
}

const STATUS_LABELS: Record<string, string> = {
    DRAFT: '準備中',
    ALLOCATING: '配卡中',
    SETTLED: '已結算',
    ARCHIVED: '已結團',
}

// 回傳標籤文字與 Tailwind 顏色樣式；stripe 是同一個狀態的實心色（後台卡盒清單左邊的色條）
// 群內剩卡停售（剩卡可能轉上露天）只在後台標出（forAdmin）；群友那邊一律顯示中性的「已配卡」
export function getBoxStatusBadge(box: BoxTiming, now: Date = new Date(), { forAdmin = false }: { forAdmin?: boolean } = {}) {
    switch (getBoxPhase(box, now)) {
        case 'OPEN':
            return { label: '預購中', className: 'bg-emerald-100 text-emerald-800', stripe: 'bg-emerald-500' }
        case 'ADDON':
            return { label: '加購中', className: 'bg-yellow-100 text-yellow-800', stripe: 'bg-yellow-400' }
        case 'LEFTOVER':
            return box.leftoverClosedAt
                ? { label: forAdmin ? '剩卡停售' : '已配卡', className: 'bg-gray-100 text-gray-700', stripe: 'bg-gray-400' }
                : { label: '剩卡加購', className: 'bg-orange-100 text-orange-800', stripe: 'bg-orange-500' }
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

// ---------- 尚未開放的卡盒前台不顯示 ----------
// 大廳不列出、卡盒頁不顯示卡表，開放時間一到自動出現（避免群友以為下單壞了）

export const isNotYetOpen = (box: BoxTiming, now: Date = new Date()) => getBoxPhase(box, now) === 'NOT_YET'

// 距離最近一次「依時間換階段」還有幾毫秒（頁面設計時器、快取過期時間，時間到重新判斷）：
// - 尚未開放 → 預購中：開放時間
// - 預購中 → 截單後加購：截單時間（剛好在截單時間還算預購中，所以多等 1 毫秒）
// 沒有會依時間換階段的卡盒回傳 null
// 最長回傳 24 小時：setTimeout 上限約 24.8 天，太遠的時間到時再重算一次即可
export const MAX_PHASE_WAIT_MS = 24 * 60 * 60 * 1000
export function msUntilNextPhaseChange(boxes: BoxTiming[], now: Date = new Date()): number | null {
    let next: number | null = null
    for (const box of boxes) {
        const phase = getBoxPhase(box, now)
        const at =
            phase === 'NOT_YET' ? new Date(box.openAt).getTime() : phase === 'OPEN' ? new Date(box.closeAt).getTime() + 1 : null
        if (at === null) continue
        const ms = at - now.getTime()
        if (next === null || ms < next) next = ms
    }
    return next === null ? null : Math.min(next, MAX_PHASE_WAIT_MS)
}
