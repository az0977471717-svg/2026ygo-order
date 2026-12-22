import { describe, expect, it } from 'vitest'
import { boxDeleteBlock, ordersCsvRows } from './box-delete'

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
})

describe('ordersCsvRows', () => {
    it('表頭與每張號碼牌一列，狀態與退卡轉中文', () => {
        const at = new Date('2026-12-20T04:05:00Z')
        const rows = ordersCsvRows([
            { player: '小明', cardNumber: 'IMPH-JP001', cardName: '青眼白龍', rarity: 'UR', unitPrice: 120, status: 'ACTIVE', allocated: true, returnRequestedAt: at, createdAt: at },
            { player: '阿華', cardNumber: 'IMPH-JP002', cardName: '黑魔導', rarity: 'SR', unitPrice: null, status: 'CANCELLED', allocated: false, returnRequestedAt: null, createdAt: at },
        ])
        expect(rows[0]).toEqual(['群友暱稱', '卡號', '卡名', '稀有度', '單價', '狀態', '退卡狀態', '下單時間'])
        expect(rows[1].slice(0, 7)).toEqual(['小明', 'IMPH-JP001', '青眼白龍', 'UR', 120, '有效（已配到）', '申請退卡中'])
        expect(rows[2].slice(4, 7)).toEqual(['', '已取消', ''])
        expect(String(rows[1][7])).toContain('12:05')
    })
})
