import { describe, expect, it } from 'vitest'
import { MAX_QTY_PER_SKU, parseOrderItems } from './order-items'

describe('parseOrderItems', () => {
    it('略過張數 0 的品項', () => {
        expect(parseOrderItems([{ skuId: 1, qty: 2 }, { skuId: 2, qty: 0 }])).toEqual({ items: [{ skuId: 1, qty: 2 }] })
    })

    it('同一品項拆成多筆時合併張數（防止拆開送出繞過剩卡張數檢查）', () => {
        expect(
            parseOrderItems([
                { skuId: 1, qty: 1 },
                { skuId: 2, qty: 3 },
                { skuId: 1, qty: 1 },
            ])
        ).toEqual({ items: [{ skuId: 1, qty: 2 }, { skuId: 2, qty: 3 }] })
    })

    it('合併後超過上限也擋', () => {
        const r = parseOrderItems([
            { skuId: 1, qty: MAX_QTY_PER_SKU },
            { skuId: 1, qty: 1 },
        ])
        expect('error' in r).toBe(true)
    })

    it('格式錯誤與沒選卡', () => {
        expect('error' in parseOrderItems('x')).toBe(true)
        expect('error' in parseOrderItems([{ skuId: 1, qty: -1 }])).toBe(true)
        expect('error' in parseOrderItems([{ skuId: 1, qty: 1.5 }])).toBe(true)
        expect(parseOrderItems([{ skuId: 1, qty: 0 }])).toEqual({ error: '請至少選擇一張卡' })
    })
})
