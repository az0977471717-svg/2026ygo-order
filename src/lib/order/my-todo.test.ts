import { describe, expect, it } from 'vitest'
import { canEditOrder, matchesTodo, needsCheckout, orderProgress, summarizeTodo, type MyOrder } from './my-todo'

const past = '2026-11-01T12:00:00+08:00'
const future = '2026-12-20T12:00:00+08:00'
const now = new Date('2026-12-03T12:00:00+08:00')

const order = (over: Partial<MyOrder> = {}, box: Partial<MyOrder['box']> = {}): MyOrder => ({
    box: { code: 'IMPH', status: 'OPEN', openAt: past, closeAt: future, allocatedAt: null, leftoverClosedAt: null, pricesLockedAt: null, ...box },
    checkedOutAt: null,
    supplementQty: 0,
    allocatedQty: null,
    openRefund: 0,
    openCharge: 0,
    pendingReturns: 0,
    ...over,
})
const allocated = { status: 'ALLOCATING', closeAt: past, allocatedAt: past }

describe('needsCheckout', () => {
    it('配到卡且已定版、還沒結帳：要結帳', () => {
        expect(needsCheckout(order({ allocatedQty: 3 }, { ...allocated, pricesLockedAt: past }))).toBe(true)
    })
    it('還沒定版、沒配到、預購中：不用結帳', () => {
        expect(needsCheckout(order({ allocatedQty: 3 }, allocated))).toBe(false)
        expect(needsCheckout(order({ allocatedQty: 0 }, { ...allocated, pricesLockedAt: past }))).toBe(false)
        expect(needsCheckout(order())).toBe(false)
    })
    it('已結帳：只有剩卡待補結帳時要結帳', () => {
        const locked = { ...allocated, pricesLockedAt: past }
        expect(needsCheckout(order({ allocatedQty: 3, checkedOutAt: past }, locked))).toBe(false)
        expect(needsCheckout(order({ allocatedQty: 4, checkedOutAt: past, supplementQty: 1 }, locked))).toBe(true)
    })
})

describe('summarizeTodo', () => {
    it('四格加總，紅色數字只算群友要動手的卡盒（同一盒只算一次）', () => {
        const locked = { ...allocated, pricesLockedAt: past }
        const orders = [
            order({ allocatedQty: 3, openCharge: 120 }, locked), // 待結帳 + 待補繳：算一盒
            order({ allocatedQty: 2, checkedOutAt: past, openRefund: 80, pendingReturns: 1 }, locked), // 只等管理員
            order({}, {}), // 預購中
        ]
        expect(summarizeTodo(orders)).toEqual({ checkout: 1, charge: 120, refund: 80, returns: 1, actionBoxes: 1 })
    })
    it('篩選跟四格的規則一致', () => {
        const o = order({ openRefund: 50 })
        expect(matchesTodo(o, 'refund')).toBe(true)
        expect(matchesTodo(o, 'charge')).toBe(false)
    })
})

describe('orderProgress', () => {
    it('依階段給標籤', () => {
        expect(orderProgress(order(), now)).toEqual({ text: '預購中・可修改', tone: 'open' })
        expect(orderProgress(order({}, { closeAt: past }), now)).toEqual({ text: '已截單・店長配卡中', tone: 'wait' })
        expect(orderProgress(order({ allocatedQty: 3 }, allocated), now).text).toBe('等待定價')
        expect(orderProgress(order({ allocatedQty: 3 }, { ...allocated, pricesLockedAt: past }), now).tone).toBe('action')
        expect(orderProgress(order({ allocatedQty: 0 }, allocated), now).text).toBe('沒有配到卡')
        expect(orderProgress(order({ checkedOutAt: past }, allocated), now).tone).toBe('done')
    })
    it('只有預購期間能修改', () => {
        expect(canEditOrder(order(), now)).toBe(true)
        expect(canEditOrder(order({}, { closeAt: past }), now)).toBe(false)
        expect(canEditOrder(order({}, allocated), now)).toBe(false)
    })
})
