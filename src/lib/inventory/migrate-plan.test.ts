import { describe, expect, it } from 'vitest'
import { available } from './inventory-math'
import { planSkuMigration } from './migrate-plan'

const t1 = new Date('2026-12-01T10:00:00Z')
const t2 = new Date('2026-12-05T10:00:00Z')

describe('planSkuMigration', () => {
    it('露天上架：手上張數變手上現貨；導出過的在露天夾在現在手上張數以內', () => {
        expect(planSkuMigration({ stock: [{ hand: 3, exportedAt: t1, exportedQty: 5 }], preorder: [] })).toMatchObject({ onHand: 3, ruten: 3, exportedAt: t1, both: false })
        expect(planSkuMigration({ stock: [{ hand: 4, exportedAt: null, exportedQty: null }], preorder: [] })).toMatchObject({ onHand: 4, ruten: 0, exportedAt: null })
    })
    it('預購剩卡：在露天夾在現在剩卡以內；舊資料沒有導出張數就用剩卡', () => {
        expect(planSkuMigration({ stock: [], preorder: [{ left: 2, exportedAt: t1, exportedQty: 3 }] })).toMatchObject({ onHand: 0, ruten: 2 })
        expect(planSkuMigration({ stock: [], preorder: [{ left: 2, exportedAt: t1, exportedQty: null }] })).toMatchObject({ ruten: 2 })
    })
    it('兩邊都導出過：各自夾值後相加，標出來，導出時間取較晚的；還能賣不會小於 0', () => {
        const p = planSkuMigration({ stock: [{ hand: 2, exportedAt: t1, exportedQty: 5 }], preorder: [{ left: 1, exportedAt: t2, exportedQty: 1 }] })
        expect(p).toEqual({ onHand: 2, ruten: 3, fromStock: 2, fromPreorder: 1, exportedAt: t2, both: true })
        expect(available({ leftover: 1, onHand: p.onHand, ruten: p.ruten, sold: 0, shop: 0 })).toBe(0)
    })
    it('導出過但已經賣光（現在 0 張）：不留導出標記，之後可以再導出', () => {
        expect(planSkuMigration({ stock: [{ hand: 0, exportedAt: t1, exportedQty: 2 }], preorder: [{ left: 0, exportedAt: t2, exportedQty: 1 }] })).toMatchObject({
            ruten: 0,
            exportedAt: null,
            both: false,
        })
    })
})
