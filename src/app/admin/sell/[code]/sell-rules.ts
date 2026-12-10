// 「賣這盒」的規則（純函式，見 sell-rules.test.ts）

export type WizardSku = { id: number; rarity: string }
export type WizardCard = { id: number; cardNumber: string; name: string; nameZh: string | null; imageUrl: string | null; skus: WizardSku[] }

// ---------- 單卡預購：勾選要賣的品項 ----------

export const allSkuIds = (cards: WizardCard[]) => cards.flatMap((c) => c.skus.map((s) => s.id))

// 點一個稀有度：勾 / 取消
export function toggleSku(selected: ReadonlySet<number>, skuId: number): Set<number> {
    const next = new Set(selected)
    if (next.has(skuId)) next.delete(skuId)
    else next.add(skuId)
    return next
}

// 點一張卡（卡圖）：全部稀有度都勾著就全部取消，否則全部勾上
export function toggleCard(selected: ReadonlySet<number>, card: WizardCard): Set<number> {
    const next = new Set(selected)
    const allOn = card.skus.every((s) => next.has(s.id))
    for (const s of card.skus) {
        if (allOn) next.delete(s.id)
        else next.add(s.id)
    }
    return next
}

export function pickSummary(cards: WizardCard[], selected: ReadonlySet<number>) {
    const skuCount = allSkuIds(cards).filter((id) => selected.has(id)).length
    return {
        cardCount: cards.filter((c) => c.skus.some((s) => selected.has(s.id))).length,
        skuCount,
        skippedSkuCount: allSkuIds(cards).length - skuCount,
    }
}

// 依卡號、日文或中文卡名搜尋；只看某些稀有度時，卡片至少有一個符合的稀有度
// 只打數字（例 15）：找卡號最後的編號是 15 的卡（JP015），不會找到 JP115、JP150
const numberOf = (cardNumber: string) => cardNumber.match(/(\d+)$/)?.[1]
export function matchCard(c: Pick<WizardCard, 'cardNumber' | 'name' | 'nameZh'>, query: string) {
    const q = query.trim().toLowerCase()
    if (!q) return true
    if (/^\d+$/.test(q)) return Number(numberOf(c.cardNumber) ?? NaN) === Number(q)
    return c.cardNumber.toLowerCase().includes(q) || c.name.toLowerCase().includes(q) || (c.nameZh ?? '').toLowerCase().includes(q)
}

export function filterCards(cards: WizardCard[], query: string, rarities: ReadonlySet<string> | null = null): WizardCard[] {
    return cards.filter(
        (c) =>
            matchCard(c, query) &&
            (!rarities || c.skus.some((s) => rarities.has(s.rarity)))
    )
}

// 卡表裡出現的稀有度（依出現順序，不重複），給「只看」篩選用
export const raritiesOf = (cards: WizardCard[]) => [...new Set(cards.flatMap((c) => c.skus.map((s) => s.rarity)))]

// ---------- 直接上露天：每個品項手上的張數 ----------

export const MAX_QTY = 999

// 輸入框的文字 → 張數；空白或格式不對算 0，超過上限算上限
export function parseQty(text: string): number {
    const n = Number(text.trim())
    if (!Number.isInteger(n) || n < 0) return 0
    return Math.min(n, MAX_QTY)
}

export function stockSummary(qty: Readonly<Record<number, number>>) {
    const values = Object.values(qty).filter((n) => n > 0)
    return { skuCount: values.length, totalQty: values.reduce((sum, n) => sum + n, 0) }
}

// datetime-local 的值（瀏覽器當地時間）→ 預購時間的問題；沒問題回傳 null
export function timeError(openAt: string, closeAt: string, now: Date): string | null {
    if (!openAt || !closeAt) return '請填寫開放與截單時間'
    const open = new Date(openAt)
    const close = new Date(closeAt)
    if (Number.isNaN(open.getTime()) || Number.isNaN(close.getTime())) return '時間格式錯誤'
    if (open >= close) return '截單時間必須晚於開放時間'
    if (close <= now) return '截單時間已經過了'
    return null
}

// 依稀有度一次填：plan = { UR: 1, SR: 2 }（沒寫的稀有度不動）；onlyEmpty = 只填還沒填（0）的品項
// 回傳新的張數與這次填了幾項、幾張（確認視窗用）
export function fillByRarity(
    cards: WizardCard[],
    qty: Readonly<Record<number, number>>,
    plan: Readonly<Record<string, number>>,
    onlyEmpty: boolean
): { next: Record<number, number>; items: number; total: number } {
    const next = { ...qty }
    let items = 0
    let total = 0
    for (const c of cards)
        for (const s of c.skus) {
            const n = plan[s.rarity]
            if (n === undefined || (onlyEmpty && (qty[s.id] ?? 0) > 0)) continue
            next[s.id] = Math.max(0, Math.min(MAX_QTY, n))
            items++
            total += next[s.id]
        }
    return { next, items, total }
}
