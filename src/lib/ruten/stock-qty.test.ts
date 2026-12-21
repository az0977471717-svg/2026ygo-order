import { describe, expect, it } from 'vitest'
import { planStockQty } from './stock-qty'

describe('planStockQty', () => {
    it('沒人同時改：照新張數存', () => {
        const plan = planStockQty([{ skuId: 1, from: 3, to: 2 }], [{ skuId: 1, qty: 3 }], 999)
        expect(plan).toEqual({ ok: true, next: [{ skuId: 1, qty: 2, delta: -1 }], concurrent: [] })
    })

    it('兩人同時從 3 按 − 存成 2：後存的人套在 2 上，結果是 1', () => {
        const plan = planStockQty([{ skuId: 1, from: 3, to: 2 }], [{ skuId: 1, qty: 2 }], 999)
        expect(plan).toEqual({ ok: true, next: [{ skuId: 1, qty: 1, delta: -1 }], concurrent: [{ skuId: 1, qty: 1 }] })
    })

    it('補貨與賣掉同時發生：加減都算進去', () => {
        const plan = planStockQty([{ skuId: 1, from: 3, to: 8 }], [{ skuId: 1, qty: 2 }], 999)
        expect(plan.ok && plan.next[0].qty).toBe(7)
    })

    it('套用後變負數或超過上限：整批不存', () => {
        expect(planStockQty([{ skuId: 1, from: 1, to: 0 }, { skuId: 2, from: 1, to: 2 }], [{ skuId: 1, qty: 0 }, { skuId: 2, qty: 1 }], 999)).toEqual({ ok: false, skuIds: [1] })
        expect(planStockQty([{ skuId: 1, from: 0, to: 5 }], [{ skuId: 1, qty: 997 }], 999)).toEqual({ ok: false, skuIds: [1] })
    })

    it('沒帶原本張數（舊版頁面）：直接設成新張數', () => {
        const plan = planStockQty([{ skuId: 1, from: null, to: 4 }], [{ skuId: 1, qty: 9 }], 999)
        expect(plan).toEqual({ ok: true, next: [{ skuId: 1, qty: 4, delta: -5 }], concurrent: [] })
    })
})
