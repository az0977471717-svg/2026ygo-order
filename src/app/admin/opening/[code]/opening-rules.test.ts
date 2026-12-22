import { describe, expect, it } from 'vitest'
import type { SkuRow } from '@/app/admin/_components/sku-rows'
import { addOf, appendSummary, decreasedRows, reasonRows, isPrefilled, parseAppendDrafts, parseQty, pendingPrefilled, pulledOf, pulledValue, hasAppendDrafts, hasInvalidPulled, isInvalidPulled } from './opening-rules'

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

describe('追加開盒確認明細', () => {
    const rows = [
        row(1, { cardNumber: 'DUNE-JP001', rarity: 'UR', name: '青眼', pulledQty: 5, demand: 8, allocated: 5 }),
        row(2, { cardNumber: 'DUNE-JP002', rarity: 'SR', name: '黑魔導', pulledQty: null, demand: 0, allocated: 0 }),
    ]

    it('列出原本 → 追加後；原本沒填當 0；找不到的品項顯示編號', () => {
        const s = appendSummary(rows, [{ skuId: 1, add: 2 }, { skuId: 2, add: 1 }, { skuId: 9, add: 1 }], false)
        expect(s.lines).toEqual(['DUNE-JP001 UR 青眼  5 → 7（+2）', 'DUNE-JP002 SR 黑魔導  0 → 1（+1）', '#9  +1'])
        expect(s.more).toBe(0)
        expect(s.promoteMax).toBe(0) // 沒公布不估遞補
    })

    it('超過上限只列前幾項，其餘算在 more', () => {
        const items = Array.from({ length: 5 }, (_, k) => ({ skuId: 1, add: k + 1 }))
        const s = appendSummary(rows, items, false, 3)
        expect(s.lines).toHaveLength(3)
        expect(s.more).toBe(2)
    })

    it('已公布：每項取 追加、排隊人數、可配張數 的最小值', () => {
        // 品項 1 排隊 3 人：追加 2 → 最多補 2；追加 5 → 最多補 3；品項 2 沒人排隊 → 0
        expect(appendSummary(rows, [{ skuId: 1, add: 2 }, { skuId: 2, add: 1 }], true).promoteMax).toBe(2)
        expect(appendSummary(rows, [{ skuId: 1, add: 5 }], true).promoteMax).toBe(3)
        // 已配到比開出還多（之前調低過）：可配張數受限
        const over = [row(3, { pulledQty: 2, demand: 6, allocated: 4 })]
        expect(appendSummary(over, [{ skuId: 3, add: 3 }], true).promoteMax).toBe(1)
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

describe('開出張數輸入檢查', () => {
    it('空白、0 ~ 999 的整數合格', () => {
        for (const v of ['', ' ', '0', '3', '999']) expect(isInvalidPulled(v)).toBe(false)
    })
    it('負數、小數、超過 999、非數字不合格', () => {
        for (const v of ['-1', '1.5', '1000', 'abc']) expect(isInvalidPulled(v)).toBe(true)
    })
    it('草稿裡有一格不合格就不能儲存', () => {
        expect(hasInvalidPulled({ 1: '2', 2: '' })).toBe(false)
        expect(hasInvalidPulled({ 1: '2', 2: '-1' })).toBe(true)
    })
})

describe('追加開盒有沒有草稿', () => {
    it('清成空白的不算（不跳離開提醒）', () => {
        expect(hasAppendDrafts({})).toBe(false)
        expect(hasAppendDrafts({ 1: '', 2: ' ' })).toBe(false)
        expect(hasAppendDrafts({ 1: '', 2: '1' })).toBe(true)
    })
})

describe('調低張數：要不要填原因', () => {
    const sku = (skuId: number, pulledQty: number | null, demand: number, allocated: number) => row(skuId, { pulledQty, demand, allocated })

    it('只有還有人排隊的調低才要填原因', () => {
        const rows = [sku(1, 5, 3, 3), sku(2, 5, 6, 5)] // 1：沒人排隊；2：有 1 人排隊
        const decreased = decreasedRows(rows, { 1: '4', 2: '5' }, true)
        expect(decreased.map((r) => r.skuId)).toEqual([1])
        expect(reasonRows(decreased)).toEqual([])
        expect(reasonRows(decreasedRows(rows, { 1: '4', 2: '4' }, true)).map((r) => r.skuId)).toEqual([2])
    })
})
