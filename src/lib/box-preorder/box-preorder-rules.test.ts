import { describe, expect, it } from 'vitest'
import {
    allocateBoxes,
    boxPhase,
    effectiveUnitPrice,
    groupUnitPrice,
    hasPrivatePricing,
    isAdminOnlyOrder,
    memberPrice,
    nextTier,
    parseBoxSaleInput,
    parseTerm,
    parseTiers,
    percentToPrice,
    pickBackfill,
    planProxyReturn,
    planQtyChange,
    qtyError,
    raisedPriceError,
    tierLadder,
    unallocatedAfter,
} from './box-preorder-rules'

const tiers = [
    { minBoxes: 20, unitPrice: 2300 },
    { minBoxes: 10, unitPrice: 2400 },
]

describe('狀態', () => {
    const now = new Date('2026-12-23T12:00:00Z')
    const base = { status: 'OPEN', openAt: new Date('2026-12-20T00:00:00Z'), closeAt: new Date('2026-12-30T00:00:00Z'), allocatedAt: null }
    it('喊單中、預約、叫貨時間過了算已叫貨', () => {
        expect(boxPhase(base, now)).toBe('OPEN')
        expect(boxPhase({ ...base, openAt: new Date('2026-12-24T00:00:00Z') }, now)).toBe('SCHEDULED')
        expect(boxPhase({ ...base, closeAt: new Date('2026-12-23T00:00:00Z') }, now)).toBe('ORDERED')
    })
    it('手動截單、公布、結束、準備中', () => {
        expect(boxPhase({ ...base, status: 'ALLOCATING' }, now)).toBe('ORDERED')
        expect(boxPhase({ ...base, status: 'ALLOCATING', allocatedAt: now }, now)).toBe('PUBLISHED')
        expect(boxPhase({ ...base, status: 'ARCHIVED', allocatedAt: now }, now)).toBe('ARCHIVED')
        expect(boxPhase({ ...base, status: 'DRAFT' }, now)).toBe('DRAFT')
    })
})

describe('團購價', () => {
    it('依全團盒數套階梯', () => {
        expect(groupUnitPrice(0, 2500, tiers)).toBe(2500)
        expect(groupUnitPrice(9, 2500, tiers)).toBe(2500)
        expect(groupUnitPrice(10, 2500, tiers)).toBe(2400)
        expect(groupUnitPrice(25, 2500, tiers)).toBe(2300)
    })
    it('下一階還差幾盒；最低階回傳 null', () => {
        expect(nextTier(18, 2500, tiers)).toEqual({ minBoxes: 20, unitPrice: 2300, need: 2 })
        expect(nextTier(3, 2500, tiers)).toEqual({ minBoxes: 10, unitPrice: 2400, need: 7 })
        expect(nextTier(20, 2500, tiers)).toBeNull()
    })
    it('完整階梯從 1 盒起', () => {
        expect(tierLadder(2500, tiers).map((t) => t.minBoxes)).toEqual([1, 10, 20])
    })
    it('降 X% 換算成整數', () => {
        expect(percentToPrice(2500, 4)).toBe(2400)
        expect(percentToPrice(2333, 3)).toBe(2263)
    })
})

describe('階梯驗證', () => {
    it('排序、要越來越便宜', () => {
        expect(parseTiers(tiers, 2500)).toEqual({ ok: true, tiers: [tiers[1], tiers[0]] })
        expect(parseTiers([{ minBoxes: 10, unitPrice: 2500 }], 2500).ok).toBe(false)
        expect(parseTiers([{ minBoxes: 10, unitPrice: 2400 }, { minBoxes: 20, unitPrice: 2450 }], 2500).ok).toBe(false)
        expect(parseTiers([{ minBoxes: 10, unitPrice: 2400 }, { minBoxes: 10, unitPrice: 2300 }], 2500).ok).toBe(false)
        expect(parseTiers([{ minBoxes: 1, unitPrice: 2400 }], 2500).ok).toBe(false)
        expect(parseTiers(null, 2500)).toEqual({ ok: true, tiers: [] })
    })
    it('開放後只能調降', () => {
        const before = { basePrice: 2500, tiers }
        expect(raisedPriceError(before, { basePrice: 2450, tiers })).toBeNull()
        expect(raisedPriceError(before, { basePrice: 2600, tiers })).toContain('只能調降')
        expect(raisedPriceError(before, { basePrice: 2500, tiers: [{ minBoxes: 10, unitPrice: 2400 }] })).toContain('20 盒')
        expect(raisedPriceError(before, { basePrice: 2500, tiers: [...tiers, { minBoxes: 30, unitPrice: 2200 }] })).toBeNull()
        // 門檻往後移等於 10~14 盒漲價
        expect(raisedPriceError(before, { basePrice: 2500, tiers: [{ minBoxes: 15, unitPrice: 2400 }, tiers[0]] })).toContain('10 盒')
    })
})

describe('個人單價', () => {
    it('會員折扣', () => {
        expect(memberPrice(2400, { discountType: 'COST', discountVal: null }, 2000)).toBe(2000)
        expect(memberPrice(2400, { discountType: 'COST', discountVal: null }, null)).toBeNull()
        expect(memberPrice(2400, { discountType: 'MINUS', discountVal: 300 }, null)).toBe(2100)
        expect(memberPrice(2400, { discountType: 'PERCENT', discountVal: 10 }, null)).toBe(2160)
        expect(memberPrice(2400, null, 2000)).toBeNull()
    })
    it('覆寫優先、會員價取較低', () => {
        const cost = { discountType: 'COST', discountVal: null }
        expect(effectiveUnitPrice({ groupPrice: 2400, term: cost, costPrice: 2000, override: null })).toEqual({ price: 2000, special: true })
        expect(effectiveUnitPrice({ groupPrice: 2400, term: cost, costPrice: 2600, override: null })).toEqual({ price: 2400, special: false })
        expect(effectiveUnitPrice({ groupPrice: 2400, term: cost, costPrice: null, override: null })).toEqual({ price: 2400, special: false })
        expect(effectiveUnitPrice({ groupPrice: 2400, term: cost, costPrice: 2000, override: 2500 })).toEqual({ price: 2500, special: true })
        expect(effectiveUnitPrice({ groupPrice: 2400, term: null, costPrice: 2000, override: null })).toEqual({ price: 2400, special: false })
        expect(hasPrivatePricing(null, null)).toBe(false)
        expect(hasPrivatePricing(cost, null)).toBe(true)
        // 取消元老設定後，已結帳舊單鎖定的價格跟團購價不同，仍只給管理員
        expect(isAdminOnlyOrder(false, 1777, 2350)).toBe(true)
        expect(isAdminOnlyOrder(false, 2350, 2350)).toBe(false)
        expect(isAdminOnlyOrder(false, null, 2350)).toBe(false)
        expect(isAdminOnlyOrder(true, 2350, 2350)).toBe(true)
    })
    it('會員設定驗證', () => {
        expect(parseTerm({ discountType: 'COST' })).toEqual({ ok: true, term: { discountType: 'COST', discountVal: null } })
        expect(parseTerm({ discountType: 'PERCENT', discountVal: 100 }).ok).toBe(false)
        expect(parseTerm({ discountType: 'MINUS', discountVal: 0 }).ok).toBe(false)
        expect(parseTerm(null)).toEqual({ ok: true, term: null })
    })
})

describe('號碼牌', () => {
    const t = (id: number, ticketNo: number, userId = 'u', disabled = false) => ({ id, ticketNo, userId, disabled })
    it('改盒數：加發或從最後退', () => {
        expect(planQtyChange([t(1, 1), t(2, 5)], 4)).toEqual({ add: 2, cancelIds: [] })
        expect(planQtyChange([t(1, 1), t(2, 5), t(3, 3)], 1)).toEqual({ add: 0, cancelIds: [3, 2] })
        expect(planQtyChange([t(1, 1)], 0)).toEqual({ add: 0, cancelIds: [1] })
    })
    it('上限', () => {
        expect(qtyError(3, null)).toBeNull()
        expect(qtyError(3, 2)).toContain('最多喊 2 盒')
        expect(qtyError(-1, null)).not.toBeNull()
        expect(qtyError(1.5, null)).not.toBeNull()
    })
    it('配盒依號碼牌、跳過停用', () => {
        const tickets = [t(3, 2, 'b'), t(1, 1, 'a'), t(2, 1, 'x', true), t(4, 3, 'c')]
        expect(allocateBoxes(tickets, 2)).toEqual([1, 3])
        expect(allocateBoxes(tickets, 10)).toEqual([1, 3, 4])
        expect(unallocatedAfter(tickets, 2).map((x) => x.id)).toEqual([2, 4])
    })
    it('遞補跳過已結帳、被退過的', () => {
        const waiting = [t(5, 4, 'a'), t(6, 5, 'b'), t(7, 6, 'c')]
        expect(pickBackfill(waiting, 1, new Set(['a']))).toEqual([6])
        expect(pickBackfill(waiting, 5, new Set())).toEqual([5, 6, 7])
    })
    it('代為退盒先退沒配到的', () => {
        const mine = [
            { id: 1, ticketNo: 1, isAllocated: true },
            { id: 2, ticketNo: 4, isAllocated: true },
            { id: 3, ticketNo: 9, isAllocated: false },
        ]
        expect(planProxyReturn(mine, 1)).toEqual({ cancelIds: [3], allocatedCount: 0 })
        expect(planProxyReturn(mine, 2)).toEqual({ cancelIds: [3, 2], allocatedCount: 1 })
    })
})

describe('開團參數', () => {
    const now = new Date('2026-12-23T00:00:00Z')
    const ok = { basePrice: 2500, tiers: [{ minBoxes: 10, unitPrice: 2400 }], openAt: '2026-12-23T00:00:00Z', closeAt: '2026-12-30T00:00:00Z' }
    it('正常', () => {
        const r = parseBoxSaleInput({ ...ok, maxPerUser: 3, costPrice: 2000 }, now)
        expect(r.ok && r.input.maxPerUser).toBe(3)
        expect(r.ok && r.input.costPrice).toBe(2000)
        const r2 = parseBoxSaleInput(ok, now)
        expect(r2.ok && r2.input.costPrice).toBeUndefined()
        const r3 = parseBoxSaleInput({ ...ok, costPrice: null }, now)
        expect(r3.ok && r3.input.costPrice).toBeNull()
    })
    it('錯誤', () => {
        expect(parseBoxSaleInput({ ...ok, basePrice: 0 }, now).ok).toBe(false)
        expect(parseBoxSaleInput({ ...ok, closeAt: '2026-12-22T00:00:00Z' }, now).ok).toBe(false)
        expect(parseBoxSaleInput({ ...ok, closeAt: '2026-12-22T00:00:00Z' }, new Date('2027-01-01'), false).ok).toBe(false)
        expect(parseBoxSaleInput({ ...ok, maxPerUser: 0 }, now).ok).toBe(false)
        expect(parseBoxSaleInput({ ...ok, costPrice: -1 }, now).ok).toBe(false)
    })
})
