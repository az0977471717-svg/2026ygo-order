import { describe, expect, it } from 'vitest'
import { computeRepriceRefund } from './reprice-refund'

const tk = (snapshots: number[], refunded: number[] = []) => snapshots.map((snapshot, i) => ({ id: i + 1, snapshot, refunded: refunded[i] ?? 0 }))
const total = (snapshots: number[], priceBefore: number | null, newPrice: number, refunded: number[] = []) =>
    computeRepriceRefund({ tickets: tk(snapshots, refunded), priceBefore, newPrice }).total

describe('computeRepriceRefund', () => {
    it('一般降價修正：退還差額', () => {
        expect(total([300, 300], 300, 200)).toBe(200)
    })

    it('連續兩次修正降價：扣除前次已退款，不重複退', () => {
        expect(total([300, 300], 200, 150, [100, 100])).toBe(100)
    })

    it('先行情調整降價、再修正降價：只退修正這一段', () => {
        expect(total([300], 200, 150)).toBe(50)
    })

    it('同訂單混合低價結帳＋漲價後補結帳，再修正降價：低價卡不抵銷高價卡應退款', () => {
        expect(total([100, 200], 200, 150)).toBe(50)
    })

    it('漲價或新價高於所有結帳快照：不退款', () => {
        expect(total([100, 200], 200, 250)).toBe(0)
    })

    it('降價修正 → 漲價 → 補買結帳 → 再降價修正：舊卡已退的不吃掉新卡應退款', () => {
        // 第 1 張 $100 結帳後修正成 $80（已退 $20）→ 漲回 $90 → 第 2 張以 $90 結帳 → 修正成 $85
        const r = computeRepriceRefund({ tickets: tk([100, 90], [20, 0]), priceBefore: 90, newPrice: 85 })
        expect(r.total).toBe(5)
        expect(r.perTicket).toEqual([{ id: 2, amount: 5 }])
    })

    it('沒有改前價格（null）：以有效價為基準', () => {
        expect(total([300], null, 200, [50])).toBe(50)
    })
})
