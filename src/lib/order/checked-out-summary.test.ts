import { describe, expect, it } from 'vitest'
import { checkedOutSummary } from './checked-out-summary'

describe('checkedOutSummary', () => {
    it('沒有調整時目前合計 = 結帳金額', () => {
        expect(checkedOutSummary(500, []).current).toBe(500)
    })
    it('只算已結清的調整，還沒結清的另列', () => {
        const s = checkedOutSummary(500, [
            { amount: -100, status: 'CLOSED' },
            { amount: -50, status: 'OPEN' },
            { amount: 30, status: 'CLOSED' },
            { amount: 20, status: 'OPEN' },
        ])
        expect(s).toEqual({ checkoutTotal: 500, closedRefund: -100, closedCharge: 30, openRefund: -50, openCharge: 20, current: 430 })
    })
})
