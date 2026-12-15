import { describe, expect, it } from 'vitest'
import { computeRepriceRefund } from './reprice-refund'

describe('computeRepriceRefund', () => {
    it('一般降價修正：退還差額', () => {
        expect(computeRepriceRefund({ snapshots: [300, 300], priceBefore: 300, newPrice: 200, priorRefunded: 0 })).toBe(200)
    })

    it('連續兩次修正降價：扣除前次已退款，不重複退', () => {
        expect(computeRepriceRefund({ snapshots: [300, 300], priceBefore: 200, newPrice: 150, priorRefunded: 200 })).toBe(100)
    })

    it('先行情調整降價、再修正降價：只退修正這一段', () => {
        expect(computeRepriceRefund({ snapshots: [300], priceBefore: 200, newPrice: 150, priorRefunded: 0 })).toBe(50)
    })

    it('同訂單混合低價結帳＋漲價後補結帳，再修正降價：低價卡不抵銷高價卡應退款', () => {
        expect(computeRepriceRefund({ snapshots: [100, 200], priceBefore: 200, newPrice: 150, priorRefunded: 0 })).toBe(50)
    })

    it('漲價或新價高於所有結帳快照：不退款', () => {
        expect(computeRepriceRefund({ snapshots: [100, 200], priceBefore: 200, newPrice: 250, priorRefunded: 0 })).toBe(0)
    })
})
