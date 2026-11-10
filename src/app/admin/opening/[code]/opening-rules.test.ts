import { describe, expect, it } from 'vitest'
import type { SkuRow } from '@/app/admin/_components/sku-rows'
import { addOf, decreasedRows, isPrefilled, parseAppendDrafts, parseQty, pendingPrefilled, pulledOf, pulledValue } from './opening-rules'

const row = (skuId: number, over: Partial<SkuRow> = {}): SkuRow => ({
    skuId,
    cardNumber: `IMPH-JP00${skuId}`,
    name: '卡',
    nameJp: 'カード',
    rarity: 'SR',
    pulledQty: null,
    prefilled: false,
    price: null,
    demand: 1,
    allocated: 0,
    ...over,
})

describe('開出張數草稿', () => {
    it('沒改過用資料庫的值，改過用草稿；空白是 null', () => {
        const r = row(1, { pulledQty: 3 })
        expect(pulledValue(r, {})).toBe('3')
        expect(pulledOf(r, { 1: '5' })).toBe(5)
        expect(pulledOf(r, { 1: '' })).toBeNull()
        expect(pulledOf(row(2), {})).toBeNull()
    })

    it('預填標記：草稿優先，沒有用資料庫的', () => {
        expect(isPrefilled(row(1, { prefilled: true }), {})).toBe(true)
        expect(isPrefilled(row(1, { prefilled: true }), { 1: false })).toBe(false)
    })

    it('還沒確認的預填只算有填張數的', () => {
        const rows = [row(1, { prefilled: true, pulledQty: 2 }), row(2, { prefilled: true }), row(3, { pulledQty: 1 })]
        expect(pendingPrefilled(rows, {}, {}).map((r) => r.skuId)).toEqual([1])
        expect(pendingPrefilled(rows, { 3: '4' }, { 3: true }).map((r) => r.skuId)).toEqual([1, 3])
    })
})

describe('decreasedRows：公布後調低要填原因', () => {
    const rows = [row(1, { pulledQty: 5 }), row(2, { pulledQty: 2 }), row(3)]

    it('公布前隨時可改，不用原因', () => {
        expect(decreasedRows(rows, { 1: '1' }, false)).toEqual([])
    })

    it('公布後調低或清空要原因；調高、原本沒填的不用', () => {
        const drafts = { 1: '3', 2: '', 3: '0' }
        expect(decreasedRows(rows, drafts, true).map((r) => r.skuId)).toEqual([1, 2])
        expect(decreasedRows(rows, { 1: '6' }, true)).toEqual([])
    })
})

describe('追加開盒', () => {
    it('解析有效項目與合計，0 和空白不算', () => {
        const { items, invalid, total } = parseAppendDrafts({ 1: '2', 2: '', 3: '0', 4: '3' })
        expect(items).toEqual([
            { skuId: 1, add: 2 },
            { skuId: 4, add: 3 },
        ])
        expect(invalid).toBe(false)
        expect(total).toBe(5)
    })

    it('小數、負數、超過 999 是格式錯誤', () => {
        expect(parseAppendDrafts({ 1: '1.5' }).invalid).toBe(true)
        expect(parseAppendDrafts({ 1: '-1' }).invalid).toBe(true)
        expect(parseAppendDrafts({ 1: '1000' }).invalid).toBe(true)
    })

    it('每一行的追加張數', () => {
        expect(addOf({ 1: '2' }, 1)).toBe(2)
        expect(addOf({ 1: 'x' }, 1)).toBe(0)
        expect(addOf({}, 1)).toBe(0)
    })
})

describe('parseQty', () => {
    it('0 ~ 999 的整數；可設最小值', () => {
        expect(parseQty('0')).toEqual({ valid: true, value: 0 })
        expect(parseQty('0', 1).valid).toBe(false)
        expect(parseQty(' ').valid).toBe(false)
        expect(parseQty('1000').valid).toBe(false)
        expect(parseQty('2.5').valid).toBe(false)
    })
})
