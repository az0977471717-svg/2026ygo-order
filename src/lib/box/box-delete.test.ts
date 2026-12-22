import { describe, expect, it } from 'vitest'
import { boxDeleteBlock, FORCE_DELETE_MAX_CHECKED_OUT, forceDeleteBlock, needsForceDelete, ordersCsvRows } from './box-delete'

describe('boxDeleteBlock', () => {
    it('沒有訂單照舊可刪（不管有沒有勾、有沒有定版）', () => {
        expect(boxDeleteBlock({ orders: 0, priceLocked: false, withOrders: false })).toBeNull()
        expect(boxDeleteBlock({ orders: 0, priceLocked: false, withOrders: true, rutenItems: 1 })).toContain('撥給過露天')
        expect(boxDeleteBlock({ orders: 0, priceLocked: true, withOrders: false })).toBeNull()
    })
    it('有訂單沒定版：要勾連同訂單一起刪除', () => {
        expect(boxDeleteBlock({ orders: 2, priceLocked: false, withOrders: false })).toContain('勾選')
        expect(boxDeleteBlock({ orders: 2, priceLocked: false, withOrders: true })).toBeNull()
    })
    it('有訂單已定版：勾了也不能刪，只能封存', () => {
        expect(boxDeleteBlock({ orders: 2, priceLocked: true, withOrders: true })).toContain('封存')
    })
    it('純群內現貨的盒沒有定版：有人結帳、或有未結清補退款，勾了也不能刪', () => {
        expect(boxDeleteBlock({ orders: 12, priceLocked: false, withOrders: true, checkedOutPlayers: 12 })).toContain('12 位群友結帳')
        expect(boxDeleteBlock({ orders: 1, priceLocked: false, withOrders: true, openAdjustments: 1 })).toContain('沒結清')
        expect(boxDeleteBlock({ orders: 1, priceLocked: false, withOrders: true, checkedOutPlayers: 0, openAdjustments: 0 })).toBeNull()
    })
})

describe('needsForceDelete', () => {
    it('撥給過露天、或有訂單而且已定版／有人結帳／有未結清補退款：要強制刪除', () => {
        expect(needsForceDelete({ orders: 0, priceLocked: false, rutenItems: 3 })).toBe(true)
        expect(needsForceDelete({ orders: 2, priceLocked: true })).toBe(true)
        expect(needsForceDelete({ orders: 2, priceLocked: false, checkedOutPlayers: 1 })).toBe(true)
        expect(needsForceDelete({ orders: 2, priceLocked: false, openAdjustments: 1 })).toBe(true)
    })
    it('沒訂單沒露天、或有訂單但沒定版沒結帳：走一般刪除', () => {
        expect(needsForceDelete({ orders: 0, priceLocked: true })).toBe(false)
        expect(needsForceDelete({ orders: 2, priceLocked: false, checkedOutPlayers: 0, openAdjustments: 0 })).toBe(false)
    })
})

describe('forceDeleteBlock', () => {
    it('已結帳上限內可以強制刪，超過就擋（上限 3 位）', () => {
        expect(FORCE_DELETE_MAX_CHECKED_OUT).toBe(3)
        expect(forceDeleteBlock({ checkedOutPlayers: 0, openAdjustments: 0 })).toBeNull()
        expect(forceDeleteBlock({ checkedOutPlayers: 3, openAdjustments: 0 })).toBeNull()
        expect(forceDeleteBlock({ checkedOutPlayers: 4, openAdjustments: 0 })).toContain('正式團')
    })
    it('有未結清的退款／補收一律擋下，而且先報這個', () => {
        expect(forceDeleteBlock({ checkedOutPlayers: 1, openAdjustments: 2 })).toContain('2 筆退款／補收沒結清')
        expect(forceDeleteBlock({ checkedOutPlayers: 9, openAdjustments: 1 })).toContain('沒結清')
    })
})

describe('ordersCsvRows', () => {
    it('表頭與每張號碼牌一列，狀態與退卡轉中文', () => {
        const at = new Date('2026-12-20T04:05:00Z')
        const rows = ordersCsvRows([
            { player: '小明', sale: '預購', orderedPrice: null, cardNumber: 'IMPH-JP001', cardName: '青眼白龍', rarity: 'UR', unitPrice: 120, status: 'ACTIVE', allocated: true, returnRequestedAt: at, createdAt: at },
            { player: '阿華', sale: '群內現貨 #2', orderedPrice: 90, cardNumber: 'IMPH-JP002', cardName: '黑魔導', rarity: 'SR', unitPrice: null, status: 'CANCELLED', allocated: false, returnRequestedAt: null, createdAt: at },
        ])
        expect(rows[0]).toEqual(['群友暱稱', '販售', '卡號', '卡名', '稀有度', '下單價', '單價', '狀態', '退卡狀態', '下單時間'])
        expect(rows[1].slice(0, 9)).toEqual(['小明', '預購', 'IMPH-JP001', '青眼白龍', 'UR', '', 120, '有效（已配到）', '申請退卡中'])
        expect(rows[2].slice(1, 9)).toEqual(['群內現貨 #2', 'IMPH-JP002', '黑魔導', 'SR', 90, '', '已取消', ''])
        expect(String(rows[1][9])).toContain('12:05')
    })
})
