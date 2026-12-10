import { MAX_STOCK_QTY } from '@/lib/sale/sale-input'

// 露天上架「調整手上張數」的規則（stock-qty-panel；測試見 stock-qty-rules.test.ts）
// drafts：還沒儲存的輸入（字串，可能打到一半）；沒有 = 照目前張數

type Item = { skuId: number; rarity: string; qty: number }

const clamp = (n: number) => Math.max(0, Math.min(MAX_STOCK_QTY, n))

// 目前顯示的張數：有合法的輸入用輸入，否則用目前張數
export function shownQty(item: Item, drafts: Readonly<Record<number, string>>): number {
    const d = drafts[item.skuId]
    if (d === undefined || d.trim() === '') return item.qty
    const n = Number(d)
    return Number.isInteger(n) ? clamp(n) : item.qty
}

// − / ＋：從目前顯示的張數加減，夾在 0 ~ MAX_STOCK_QTY
export const stepQty = (item: Item, drafts: Readonly<Record<number, string>>, delta: number) => String(clamp(shownQty(item, drafts) + delta))

// 補貨：依稀有度每項「加」幾張（加在目前顯示的張數上，不蓋掉）；沒寫的稀有度不動
export function addByRarity(
    items: Item[],
    drafts: Readonly<Record<number, string>>,
    plan: Readonly<Record<string, number>>
): { next: Record<number, string>; items: number; added: number } {
    const next = { ...drafts }
    let count = 0
    let added = 0
    for (const i of items) {
        const n = plan[i.rarity]
        if (!n) continue
        const before = shownQty(i, drafts)
        const after = clamp(before + n)
        if (after === before) continue
        next[i.skuId] = String(after)
        count++
        added += after - before
    }
    return { next, items: count, added }
}

// 這次改了什麼（儲存按鈕用）：幾項、共扣幾張、共加幾張
export function changeSummary(items: Item[], drafts: Readonly<Record<number, string>>) {
    let count = 0
    let minus = 0
    let plus = 0
    for (const i of items) {
        if (drafts[i.skuId] === undefined) continue
        const diff = shownQty(i, drafts) - i.qty
        if (diff === 0) continue
        count++
        if (diff < 0) minus -= diff
        else plus += diff
    }
    return { count, minus, plus }
}
