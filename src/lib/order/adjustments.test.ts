import { describe, expect, it } from 'vitest'
import { supplementChargeAmount } from './adjustments'

describe('supplementChargeAmount', () => {
    it('補結帳有金額：記一筆補繳', () => {
        expect(supplementChargeAmount(true, 300)).toBe(300)
    })
    it('補結帳 $0 剩卡：不記調整帳', () => {
        expect(supplementChargeAmount(true, 0)).toBeNull()
    })
    it('第一次結帳：不記調整帳（金額記在訂單上）', () => {
        expect(supplementChargeAmount(false, 300)).toBeNull()
    })
})
