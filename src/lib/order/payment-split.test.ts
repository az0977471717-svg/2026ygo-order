import { describe, expect, it } from 'vitest'
import { confirmTotalOf, leftoverNote, paymentSplit } from './payment-split'

const fmt = (n: number) => `$${n}`

describe('paymentSplit', () => {
    it('首次結帳 100、之後庫存 50：確認 100，庫存 50 走補收', () => {
        expect(paymentSplit({ checkoutTotal: 100, total: 150 })).toEqual({ confirm: 100, leftover: 50 })
    })
    it('沒有庫存時差額 0；還沒結帳視為 0；不會出現負數', () => {
        expect(paymentSplit({ checkoutTotal: 100, total: 100 })).toEqual({ confirm: 100, leftover: 0 })
        expect(paymentSplit({ checkoutTotal: null, total: 80 })).toEqual({ confirm: 0, leftover: 80 })
        expect(paymentSplit({ checkoutTotal: 100, total: 90 })).toEqual({ confirm: 100, leftover: 0 })
    })
})

describe('confirmTotalOf', () => {
    it('合計只加首次結帳金額（和展開後的「已收款 $X」一致）', () => {
        expect(confirmTotalOf([{ checkoutTotal: 100, total: 150 }, { checkoutTotal: 30, total: 30 }])).toBe(130)
    })
})

describe('leftoverNote', () => {
    it('有庫存才說明', () => {
        expect(leftoverNote({ checkoutTotal: 100, total: 150 }, fmt)).toBe('確認收款只含首次結帳 $100；庫存 $50 為補收，在財務頁確認')
        expect(leftoverNote({ checkoutTotal: 100, total: 100 }, fmt)).toBeNull()
    })
})
