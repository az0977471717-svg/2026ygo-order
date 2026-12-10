import { describe, expect, it } from 'vitest'
import { addByRarity, changeSummary, shownQty, stepQty } from './stock-qty-rules'

const items = [
    { skuId: 1, rarity: 'UR', qty: 1 },
    { skuId: 2, rarity: 'UR', qty: 0 },
    { skuId: 3, rarity: 'N', qty: 3 },
]

describe('調整手上張數', () => {
    it('− / ＋ 從目前顯示的張數加減，不會小於 0', () => {
        expect(stepQty(items[0], {}, -1)).toBe('0')
        expect(stepQty(items[0], { 1: '0' }, -1)).toBe('0')
        expect(stepQty(items[2], { 3: '5' }, 1)).toBe('6')
        expect(shownQty(items[2], { 3: '' })).toBe(3)
    })
    it('補貨：依稀有度「加」在目前張數上，沒寫的稀有度不動', () => {
        expect(addByRarity(items, { 1: '2' }, { UR: 1 })).toEqual({ next: { 1: '3', 2: '1' }, items: 2, added: 2 })
    })
    it('改了什麼：分開算扣掉、加上', () => {
        expect(changeSummary(items, { 1: '0', 2: '0', 3: '5' })).toEqual({ count: 2, minus: 1, plus: 2 })
    })
})
