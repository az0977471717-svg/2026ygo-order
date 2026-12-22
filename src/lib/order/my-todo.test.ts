import { describe, expect, it } from 'vitest'
import { canEditOrder, lobbyStatus, matchesTodo, needsCheckout, orderProgress, summarizeTodo, type MyOrder, type MyOrderRow } from './my-todo'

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
    it('退卡審核中或有未定價品項時不算待結帳（避免亮無法消掉的紅點）', () => {
        const locked = { ...allocated, pricesLockedAt: past }
        expect(needsCheckout(order({ allocatedQty: 3, pendingReturns: 1 }, locked))).toBe(false)
        expect(needsCheckout(order({ allocatedQty: 3, unpricedQty: 1 }, locked))).toBe(false)
        expect(needsCheckout(order({ allocatedQty: 4, checkedOutAt: past, supplementQty: 1, unpricedQty: 1 }, locked))).toBe(false)
    })
    it('已結帳：只有已定版且現貨都已定價的待補結帳才要結帳', () => {
        const locked = { ...allocated, pricesLockedAt: past }
        expect(needsCheckout(order({ allocatedQty: 3, checkedOutAt: past }, locked))).toBe(false)
        expect(needsCheckout(order({ allocatedQty: 4, checkedOutAt: past, supplementQty: 1 }, locked))).toBe(true)
        expect(needsCheckout(order({ allocatedQty: 4, checkedOutAt: past, supplementQty: 1 }, allocated))).toBe(false)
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
    it('沒公布配卡就封存：顯示已結束，不是等待配卡', () => {
        expect(orderProgress(order({}, { status: 'ARCHIVED', closeAt: past }), now)).toEqual({ text: '已結束', tone: 'done' })
    })
    it('卡已全部退回、還有未結清的帳：標出待補繳 / 退款待確認', () => {
        const locked = { ...allocated, pricesLockedAt: past }
        expect(orderProgress(order({ orderedQty: 0, allocatedQty: 0, openRefund: 200 }, locked), now)).toEqual({ text: '卡已全部退回・有一筆退款待確認', tone: 'wait' })
        expect(orderProgress(order({ orderedQty: 0, allocatedQty: 0, openCharge: 50 }, locked), now)).toEqual({ text: '卡已全部退回・待補繳', tone: 'action' })
    })
    it('依階段給標籤', () => {
        expect(orderProgress(order(), now)).toEqual({ text: '預購中・可修改', tone: 'open' })
        expect(orderProgress(order({}, { closeAt: past }), now)).toEqual({ text: '已截單・店長配卡中', tone: 'wait' })
        expect(orderProgress(order({ allocatedQty: 3 }, allocated), now).text).toBe('等待定價')
        expect(orderProgress(order({ allocatedQty: 3 }, { ...allocated, pricesLockedAt: past }), now).tone).toBe('action')
        expect(orderProgress(order({ allocatedQty: 3, pendingReturns: 1 }, { ...allocated, pricesLockedAt: past }), now)).toEqual({
            text: '退卡審核中',
            tone: 'wait',
        })
        expect(orderProgress(order({ allocatedQty: 0 }, allocated), now).text).toBe('沒有配到卡')
        expect(orderProgress(order({ checkedOutAt: past }, allocated), now).tone).toBe('done')
    })
    it('只有預購期間能修改', () => {
        expect(canEditOrder(order(), now)).toBe(true)
        expect(canEditOrder(order({}, { closeAt: past }), now)).toBe(false)
        expect(canEditOrder(order({}, allocated), now)).toBe(false)
    })
})

describe('lobbyStatus：大廳「我的狀態」', () => {
    const row = (over: Partial<MyOrder> = {}, box: Partial<MyOrder['box']> = {}): MyOrderRow => {
        const o = order(over, box)
        return { ...o, box: { ...o.box, name: '測試盒' }, orderedQty: 4, ticketNos: [1], total: 0, unpricedQty: 0 }
    }
    it('依階段講現在要做什麼', () => {
        expect(lobbyStatus(row(), now)).toMatchObject({ text: '已訂 4 張・截單前可修改', tone: 'open', link: '修改 →' })
        expect(lobbyStatus(row({}, { closeAt: past }), now)).toMatchObject({ text: '已訂 4 張・等店長公布配卡', tone: 'wait' })
        expect(lobbyStatus(row({ allocatedQty: 3 }, allocated), now).text).toBe('配到 3 張・等店長定價')
        expect(lobbyStatus(row({ allocatedQty: 3 }, { ...allocated, pricesLockedAt: past }), now)).toMatchObject({ text: '配到 3 張・待結帳', tone: 'action', link: '去結帳 →' })
        expect(lobbyStatus(row({ allocatedQty: 3, pendingReturns: 1 }, { ...allocated, pricesLockedAt: past }), now).text).toBe('配到 3 張・退卡審核中 1 張')
        expect(lobbyStatus(row({ allocatedQty: 0 }, allocated), now).text).toBe('這盒沒有配到卡')
        expect(lobbyStatus(row({ checkedOutAt: past }, allocated), now).tone).toBe('done')
        expect(lobbyStatus(row({ checkedOutAt: past, openCharge: 150 }, allocated), now)).toMatchObject({
            text: '待補繳 $150',
            tone: 'action',
            link: '查看 →',
        })
        expect(lobbyStatus(row({ checkedOutAt: past, supplementQty: 1 }, { ...allocated, pricesLockedAt: past }), now)).toMatchObject({
            tone: 'action',
            link: '去補結帳 →',
        })
        expect(lobbyStatus(row({ checkedOutAt: past, supplementQty: 1 }, allocated), now)).toMatchObject({
            text: '現貨等店長定價',
            tone: 'wait',
        })
    })
})
