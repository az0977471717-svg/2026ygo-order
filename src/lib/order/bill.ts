// 單卡費用計算：前台（玩家）與後台（依玩家）共用，確保金額一致
// 此檔不可 import prisma，因為瀏覽器端也會使用
//
// 計費張數：
// - 配卡公布前：以「預購的所有有效卡」計算，屬於預估金額
// - 配卡公布後：只計算「配到的卡」
// 明細依卡號排序，同卡號依品項建立順序（即匯入時的稀有度順序）
// 單價：已結帳的卡用結帳時鎖定的單價（unit_price_snapshot），其餘用品項目前的定價（card_skus.reference_price）
// 未定價的品項不計入總額，另外列出張數
// 卡名：有中文名用中文名，沒有用日文名

import { cardName } from '../box/display-name'

export type BillTicket = {
    isAllocated: boolean
    unitPriceSnapshot?: number | null
    sku: {
        id: number
        rarity: string
        referencePrice: number | null
        card: { cardNumber: string; name: string; nameZh?: string | null }
    }
}

export type BillLine = {
    skuId: number
    cardNumber: string
    name: string
    rarity: string
    qty: number
    unitPrice: number | null
    subtotal: number | null
}

export type Bill = {
    lines: BillLine[]
    totalQty: number
    total: number
    unpricedQty: number
}

export const MAX_PRICE = 9_999_999

export function computeBill(tickets: BillTicket[], published: boolean): Bill {
    // 以「品項 + 單價」分組，同品項若有不同的鎖定單價會分開列
    const map = new Map<string, BillLine>()
    for (const t of tickets) {
        if (published && !t.isAllocated) continue
        const unitPrice = t.unitPriceSnapshot ?? t.sku.referencePrice
        const key = `${t.sku.id}:${unitPrice}`
        const line = map.get(key) ?? {
            skuId: t.sku.id,
            cardNumber: t.sku.card.cardNumber,
            name: cardName(t.sku.card),
            rarity: t.sku.rarity,
            qty: 0,
            unitPrice,
            subtotal: null,
        }
        line.qty++
        map.set(key, line)
    }

    const lines = [...map.values()].sort(
        (a, b) => a.cardNumber.localeCompare(b.cardNumber) || a.skuId - b.skuId
    )
    let total = 0
    let totalQty = 0
    let unpricedQty = 0
    for (const line of lines) {
        totalQty += line.qty
        if (line.unitPrice === null) {
            unpricedQty += line.qty
        } else {
            line.subtotal = line.unitPrice * line.qty
            total += line.subtotal
        }
    }
    return { lines, totalQty, total, unpricedQty }
}

// 只要總額、不要明細時（我的訂單列表）：不需要卡號、卡名，查詢可以不連帶查卡片；結果與 computeBill 的 total / unpricedQty 相同
export function billTotals(
    tickets: { isAllocated: boolean; unitPriceSnapshot?: number | null; referencePrice: number | null }[],
    published: boolean
): { total: number; unpricedQty: number } {
    let total = 0
    let unpricedQty = 0
    for (const t of tickets) {
        if (published && !t.isAllocated) continue
        const unitPrice = t.unitPriceSnapshot ?? t.referencePrice
        if (unitPrice === null) unpricedQty++
        else total += unitPrice
    }
    return { total, unpricedQty }
}

export function formatPrice(n: number) {
    return `$${n.toLocaleString('zh-TW')}`
}
