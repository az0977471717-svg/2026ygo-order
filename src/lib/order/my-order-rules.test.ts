import { describe, expect, it } from 'vitest'
import { groupBySku, orderRules, pickLatest, priceInfo, qtyNoticeSkuIds, returnReason, type OrderBox, type OrderTicket, lockNotice } from './my-order-rules'

const openAt = '2026-11-01T12:00:00+08:00'
const closeAt = '2026-11-10T20:00:00+08:00'
const duringPreorder = new Date('2026-11-05T12:00:00+08:00')
const afterClose = new Date('2026-11-11T12:00:00+08:00')
const preorderAt = '2026-11-05T10:00:00+08:00' // 截單前下的單
const addonAt = '2026-11-11T10:00:00+08:00' // 截單後下的單（加購）

const box = (over: Partial<OrderBox> = {}): OrderBox => ({
    code: 'IMPH',
    name: '測試盒',
    status: 'OPEN',
    openAt,
    closeAt,
    allocatedAt: null,
    pricesLockedAt: null,
    ...over,
})
const published = (over: Partial<OrderBox> = {}) => box({ status: 'ALLOCATING', allocatedAt: afterClose.toISOString(), ...over })

let nextId = 1
const ticket = (over: Partial<OrderTicket> = {}, sku: Partial<OrderTicket['sku']> = {}): OrderTicket => ({
    id: nextId++,
    skuId: sku.id ?? 1,
    ticketNo: 1,
    isAllocated: false,
    unitPriceSnapshot: null,
    createdAt: preorderAt,
    returnRequestedAt: null,
    ...over,
    sku: {
        id: 1,
        rarity: 'SR',
        referencePrice: 100,
        pulledQty: null,
        card: { cardNumber: 'IMPH-JP001', name: 'カード', nameZh: null },
        ...sku,
    },
})

const rules = (b: OrderBox, tickets: OrderTicket[], now: Date, over: { approved?: boolean; checkedOut?: boolean } = {}) =>
    orderRules({ box: b, tickets, approved: over.approved ?? true, checkedOut: over.checkedOut ?? false, now })

describe('取消與申請退卡', () => {
    it('預購期間：可直接取消，不用申請退卡', () => {
        const t = ticket()
        const r = rules(box(), [t], duringPreorder)
        expect(r.canCancel(t)).toBe(true)
        expect(r.canReturn(t)).toBe(false)
    })

    it('未審核的會員什麼都不能做', () => {
        const t = ticket()
        const r = rules(box(), [t], duringPreorder, { approved: false })
        expect(r.canCancel(t)).toBe(false)
        expect(r.canReturn(t)).toBe(false)
    })

    it('截單後到公布配卡前（店長配卡中）：不能取消，也不能申請退卡', () => {
        const pre = ticket()
        const addon = ticket({ createdAt: addonAt }) // 以前規則留下的加購明細也一樣
        const r = rules(box(), [pre, addon], afterClose)
        expect(r.isAllocating).toBe(true)
        for (const t of [pre, addon]) {
            expect(r.canCancel(t)).toBe(false)
            expect(r.canReturn(t)).toBe(false)
        }
        expect(rules(published(), [pre], afterClose).isAllocating).toBe(false)
    })

    it('配卡公布後：只有配到的卡能申請退卡，沒配到的不能', () => {
        const got = ticket({ isAllocated: true })
        const missed = ticket()
        const r = rules(published(), [got, missed], afterClose)
        expect(r.canReturn(got)).toBe(true)
        expect(r.canReturn(missed)).toBe(false)
        expect(r.canCancel(missed)).toBe(false)
    })

    it('已申請退卡、已結帳、已封存都不能再申請', () => {
        const pending = ticket({ isAllocated: true, returnRequestedAt: afterClose.toISOString() })
        const got = ticket({ isAllocated: true })
        expect(rules(published(), [pending], afterClose).canReturn(pending)).toBe(false)
        expect(rules(published(), [got], afterClose, { checkedOut: true }).canReturn(got)).toBe(false)
        expect(rules(published({ status: 'ARCHIVED' }), [got], afterClose).canReturn(got)).toBe(false)
    })

    it('退卡申請期限：定版當天 23:59 前可以申請，之後不行', () => {
        const got = ticket({ isAllocated: true })
        const b = published({ pricesLockedAt: '2026-11-16T14:00:00+08:00' })
        const before = rules(b, [got], new Date('2026-11-16T23:59:00+08:00'))
        expect(before.returnClosed).toBe(false)
        expect(before.canReturn(got)).toBe(true)
        const after = rules(b, [got], new Date('2026-11-17T00:00:00+08:00'))
        expect(after.returnClosed).toBe(true)
        expect(after.canReturn(got)).toBe(false)
        // 還沒定版沒有期限
        expect(rules(published(), [got], new Date('2026-12-31T12:00:00+08:00')).canReturn(got)).toBe(true)
    })

    it('定版後購買的剩卡不給反悔期（即使還在定版當天 23:59 前且未結帳）', () => {
        const lockAt = '2026-11-16T14:00:00+08:00'
        const preLock = ticket({ isAllocated: true, createdAt: '2026-11-16T13:59:59+08:00' })
        const postLock = ticket({ isAllocated: true, createdAt: '2026-11-16T14:00:00+08:00' })
        const b = published({ pricesLockedAt: lockAt })
        const r = rules(b, [preLock, postLock], new Date('2026-11-16T20:00:00+08:00'))
        expect(r.canReturn(preLock)).toBe(true)
        expect(r.canReturn(postLock)).toBe(false)
    })
})

describe('結帳', () => {
    it('配卡公布前不顯示結帳', () => {
        const r = rules(box(), [ticket()], afterClose)
        expect(r.showCheckout).toBe(false)
        expect(r.checkoutBlocker).toBe('')
    })

    it('還沒定版：顯示結帳但不能按，說明在定價', () => {
        const r = rules(published(), [ticket({ isAllocated: true })], afterClose)
        expect(r.showCheckout).toBe(true)
        expect(r.canCheckout).toBe(false)
        expect(r.checkoutBlocker).toContain('定版後才能結帳')
    })

    it('定版後有未定價的卡、或有退卡審核中，不能結帳', () => {
        const locked = published({ pricesLockedAt: afterClose.toISOString() })
        const unpriced = ticket({ isAllocated: true }, { id: 2, referencePrice: null })
        expect(rules(locked, [ticket({ isAllocated: true }), unpriced], afterClose).checkoutBlocker).toContain('1 張卡尚未定價')
        const pending = ticket({ isAllocated: true, returnRequestedAt: afterClose.toISOString() })
        expect(rules(locked, [pending], afterClose).checkoutBlocker).toContain('退卡申請審核中')
    })

    it('定版且都有價格：可以結帳，金額只算配到的卡', () => {
        const locked = published({ pricesLockedAt: afterClose.toISOString() })
        const r = rules(locked, [ticket({ isAllocated: true }), ticket({ isAllocated: true }), ticket()], afterClose)
        expect(r.canCheckout).toBe(true)
        expect(r.payBill).toMatchObject({ totalQty: 2, total: 200 })
        expect(r.bill.totalQty).toBe(2)
    })

    it('結帳後又買剩卡：補結帳只算還沒鎖定單價的卡', () => {
        const locked = published({ pricesLockedAt: afterClose.toISOString() })
        const paid = ticket({ isAllocated: true, unitPriceSnapshot: 90 })
        const leftover = ticket({ isAllocated: true }, { id: 2, referencePrice: 50 })
        const r = rules(locked, [paid, leftover], afterClose, { checkedOut: true })
        expect(r.supplement).toBe(true)
        expect(r.showCheckout).toBe(true)
        expect(r.payBill).toMatchObject({ totalQty: 1, total: 50 })
        expect(r.bill.total).toBe(140)
    })

    it('結帳後沒有新的剩卡：不再顯示結帳', () => {
        const locked = published({ pricesLockedAt: afterClose.toISOString() })
        const r = rules(locked, [ticket({ isAllocated: true, unitPriceSnapshot: 90 })], afterClose, { checkedOut: true })
        expect(r.supplement).toBe(false)
        expect(r.showCheckout).toBe(false)
    })

    it('封存後仍然可以結帳', () => {
        const archived = published({ status: 'ARCHIVED', pricesLockedAt: afterClose.toISOString() })
        expect(rules(archived, [ticket({ isAllocated: true })], afterClose).canCheckout).toBe(true)
    })
})

describe('分組與號碼牌', () => {
    it('依品項分組，依卡號排序', () => {
        const a = ticket({}, { id: 2, card: { cardNumber: 'IMPH-JP002', name: 'B', nameZh: '乙' } })
        const b = ticket({}, { id: 1, card: { cardNumber: 'IMPH-JP001', name: 'A', nameZh: null } })
        const groups = groupBySku([a, b, { ...a, id: 99 }])
        expect(groups.map((g) => [g.cardNumber, g.name, g.tickets.length])).toEqual([
            ['IMPH-JP001', 'A', 1],
            ['IMPH-JP002', '乙', 2],
        ])
    })

    it('先處理排在最後面的號碼牌，只取符合條件的', () => {
        const list = [ticket({ ticketNo: 3 }), ticket({ ticketNo: 7 }), ticket({ ticketNo: 5, returnRequestedAt: preorderAt })]
        const picked = pickLatest(list, (t) => !t.returnRequestedAt, 1)
        expect(picked.map((t) => t.ticketNo)).toEqual([7])
        expect(pickLatest(list, () => true, 5).map((t) => t.ticketNo)).toEqual([7, 5, 3])
    })
})

describe('returnReason：立即生效 / 需審核的原因', () => {
    it('依階段說明', () => {
        expect(returnReason('cancel', { isPreorder: true, isPublished: false })).toContain('截單前還在收單')
        expect(returnReason('return', { isPreorder: false, isPublished: false })).toContain('公布配卡後才能申請退卡')
        expect(returnReason('return', { isPreorder: false, isPublished: true })).toContain('已經配給你')
    })
})

describe('qtyNoticeSkuIds：調低張數的原因只給受影響的群友', () => {
    it('品項全部配到的不顯示；有任何一張沒配到的才顯示', () => {
        const allGot = [ticket({ isAllocated: true }, { id: 1 }), ticket({ isAllocated: true }, { id: 1 })]
        const partly = [ticket({ isAllocated: true }, { id: 2 }), ticket({}, { id: 2 })]
        const none = [ticket({}, { id: 3 })]
        expect(qtyNoticeSkuIds([...allGot, ...partly, ...none])).toEqual([2, 3])
    })

    it('沒有訂單時是空的', () => {
        expect(qtyNoticeSkuIds([])).toEqual([])
    })
})

describe('priceInfo', () => {
    it('單價一致時有單價，不同鎖定單價時只有小計', () => {
        expect(priceInfo([ticket(), ticket()])).toEqual({ unpriced: 0, subtotal: 200, unit: 100 })
        expect(priceInfo([ticket({ unitPriceSnapshot: 80 }), ticket()])).toMatchObject({ subtotal: 180, unit: undefined })
    })

    it('未定價的不計入小計', () => {
        expect(priceInfo([ticket({}, { referencePrice: null })])).toEqual({ unpriced: 1, subtotal: 0, unit: null })
    })
})

describe('lockNotice：定版後頂端提示', () => {
    const base = { locked: true, isPublished: true, approved: true, checkedOut: false, isArchived: false, totalQty: 3, returnClosed: false, hasReturnableOrPending: true }
    it('公布配卡前就定版：提示等公布後結帳，不叫群友現在結帳', () => {
        expect(lockNotice({ ...base, isPublished: false, hasReturnableOrPending: false })).toBe('early')
        expect(lockNotice({ ...base, isPublished: false, returnClosed: true })).toBe('early')
    })
    it('未核准、已結帳、已封存、沒有卡、還沒定版：不顯示', () => {
        expect(lockNotice({ ...base, approved: false })).toBeNull()
        expect(lockNotice({ ...base, checkedOut: true })).toBeNull()
        expect(lockNotice({ ...base, isArchived: true })).toBeNull()
        expect(lockNotice({ ...base, totalQty: 0 })).toBeNull()
        expect(lockNotice({ ...base, locked: false })).toBeNull()
    })
    it('公布後：過期 / 可退 / 只剩結帳', () => {
        expect(lockNotice({ ...base, returnClosed: true })).toBe('closed')
        expect(lockNotice(base)).toBe('returnable')
        expect(lockNotice({ ...base, hasReturnableOrPending: false })).toBe('checkout')
    })
})
