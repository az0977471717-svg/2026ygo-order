import { getBoxPhase, msUntilNextPhaseChange } from '@/lib/box/box-status'

// 大廳分區：依群友現在能做什麼分組，越前面越急、能下單的機會越大
// - 預購中：截單時間近的排前面（提醒快截單）
// - 截單後加購、剩卡加購、配卡中：維持傳入順序（發售日新到舊）
// - 配卡中：管理員開始配卡、還沒公布，暫停下單
// 其他狀態（準備中、封存、SETTLED…）不放進任何區塊；大廳查詢本來就只撈 OPEN / ALLOCATING（lib/box/catalog.ts），
// 這裡再擋一次，避免以後啟用 SETTLED（整盒販售）時被誤標成「配卡中」
// 尚未開放的卡盒由呼叫端先濾掉；沒有卡盒的區塊不回傳

export type LobbySectionKey = 'OPEN' | 'ADDON' | 'LEFTOVER' | 'PAUSED'

export const LOBBY_SECTIONS: { key: LobbySectionKey; title: string; short: string; dot: string }[] = [
    { key: 'OPEN', title: '預購中', short: '預購', dot: 'bg-emerald-500' },
    { key: 'ADDON', title: '截單後加購', short: '加購', dot: 'bg-yellow-500' },
    { key: 'LEFTOVER', title: '剩卡加購', short: '剩卡', dot: 'bg-orange-500' },
    { key: 'PAUSED', title: '配卡中・暫停下單', short: '配卡中', dot: 'bg-gray-400' },
]

type SectionBox = { status: string; openAt: string; closeAt: string; allocatedAt: string | null }

export function groupLobbyBoxes<T extends SectionBox>(boxes: T[], now: Date) {
    const groups: Record<LobbySectionKey, T[]> = { OPEN: [], ADDON: [], LEFTOVER: [], PAUSED: [] }
    for (const box of boxes) {
        const phase = getBoxPhase(box, now)
        if (phase === 'OPEN' || phase === 'ADDON' || phase === 'LEFTOVER') groups[phase].push(box)
        else if (box.status === 'ALLOCATING') groups.PAUSED.push(box)
    }
    groups.OPEN.sort((a, b) => new Date(a.closeAt).getTime() - new Date(b.closeAt).getTime())
    return LOBBY_SECTIONS.map((s) => ({ ...s, boxes: groups[s.key] })).filter((s) => s.boxes.length > 0)
}

// ---------- 快截單提醒 ----------
// 預購中、離截單 2 小時內的卡盒顯示「剩 X 小時 Y 分截單」；分鐘無條件進位（剩 30 秒顯示剩 1 分鐘）

export const CLOSING_SOON_MS = 2 * 60 * 60 * 1000
const MINUTE = 60 * 1000

const msUntilClose = (box: SectionBox, now: Date) => new Date(box.closeAt).getTime() - now.getTime()

export function closingSoonText(box: SectionBox, now: Date): string | null {
    if (getBoxPhase(box, now) !== 'OPEN') return null
    const ms = msUntilClose(box, now)
    if (ms > CLOSING_SOON_MS) return null
    const minutes = Math.max(1, Math.ceil(ms / MINUTE))
    const h = Math.floor(minutes / 60)
    const m = minutes % 60
    if (h === 0) return `剩 ${m} 分鐘截單`
    return m === 0 ? `剩 ${h} 小時截單` : `剩 ${h} 小時 ${m} 分截單`
}

// 大廳下次要更新「現在時間」還有幾毫秒：開放 / 截單換階段、進入 2 小時提醒、提醒中的倒數每分鐘跳一次
// 都不需要更新回傳 null
export function msUntilLobbyRefresh(boxes: SectionBox[], now: Date): number | null {
    let next = msUntilNextPhaseChange(boxes, now)
    const consider = (ms: number) => {
        if (next === null || ms < next) next = ms
    }
    for (const box of boxes) {
        if (getBoxPhase(box, now) !== 'OPEN') continue
        const ms = msUntilClose(box, now)
        if (ms > CLOSING_SOON_MS) consider(ms - CLOSING_SOON_MS)
        // 倒數顯示的分鐘數下一次變小的時間
        else consider(ms % MINUTE || MINUTE)
    }
    return next
}
