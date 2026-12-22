import { describe, expect, it } from 'vitest'
import { allotLimit, available, groupBuyable, maxDeduct, planInventoryOp, leftoverUsed, type Stock } from './inventory-math'

const stock = (s: Partial<Stock> = {}): Stock => ({ leftover: 0, onHand: 0, ruten: 0, sold: 0, shop: 0, ...s })

describe('還能賣與露天用掉的預購剩卡', () => {
    it('還能賣 = 預購剩卡 + 手上現貨 − 在露天 − 露天已賣', () => {
        expect(available(stock({ leftover: 4, onHand: 2, ruten: 4, sold: 1 }))).toBe(1)
    })
    it('露天先用手上現貨，不夠才用到預購剩卡', () => {
        expect(leftoverUsed(stock({ leftover: 4, onHand: 2, ruten: 1 }))).toBe(0)
        expect(leftoverUsed(stock({ leftover: 4, onHand: 2, ruten: 4, sold: 1 }))).toBe(3)
    })
    it('群內現貨加購不超過預購剩卡，也不超過還能賣', () => {
        // 手上現貨夠露天用：群友可以買全部預購剩卡
        expect(groupBuyable(stock({ leftover: 3, onHand: 5, ruten: 2 }))).toBe(3)
        // 露天用掉 2 張預購剩卡
        expect(groupBuyable(stock({ leftover: 3, onHand: 1, ruten: 3 }))).toBe(1)
        // 沒有預購剩卡（周邊、手上現貨）：群友買不到
        expect(groupBuyable(stock({ onHand: 5 }))).toBe(0)
        // 資料不一致時不會變負數
        expect(groupBuyable(stock({ leftover: 1, ruten: 3 }))).toBe(0)
    })
    it('群內現貨已賣跟露天一樣從還能賣扣掉，也先用手上現貨', () => {
        const s = stock({ leftover: 3, onHand: 2, ruten: 1, shop: 3 })
        expect(available(s)).toBe(1)
        expect(leftoverUsed(s)).toBe(2)
        // 已經被群內現貨買走的卡：撥給露天、扣減手上現貨都不能超過剩下的
        expect(allotLimit(s)).toBe(1)
        expect(maxDeduct(stock({ onHand: 4, shop: 3 }))).toBe(1)
        // 預購剩卡還不能撥時，只能撥手上現貨扣掉已用掉的
        expect(allotLimit(stock({ leftover: 5, onHand: 4, shop: 3 }), false)).toBe(1)
    })
    it('扣減手上現貨最多 min(手上現貨, 還能賣)', () => {
        expect(maxDeduct(stock({ leftover: 3, onHand: 2 }))).toBe(2)
        expect(maxDeduct(stock({ leftover: 0, onHand: 5, ruten: 4 }))).toBe(1)
        expect(maxDeduct(stock({ leftover: 1, onHand: 0 }))).toBe(0)
    })
})

describe('庫存操作', () => {
    const s = stock({ leftover: 4, onHand: 2, ruten: 4, sold: 1 }) // 還能賣 1

    it('撥給露天：最多撥還能賣的張數', () => {
        expect(planInventoryOp(s, { kind: 'allot', qty: 1 })).toEqual({ ok: true, next: { onHand: 2, ruten: 5, sold: 1 }, clearExported: false, markExported: false })
        expect(planInventoryOp(s, { kind: 'allot', qty: 2 })).toMatchObject({ ok: false, error: '最多只能撥 1 張' })
    })
    it('預購還沒公布配卡的品項不能撥給露天', () => {
        expect(planInventoryOp(stock({ onHand: 3 }), { kind: 'allot', qty: 1 }, { pending: true })).toMatchObject({ ok: false })
        // 其他操作不受影響
        expect(planInventoryOp(stock({ onHand: 3 }), { kind: 'restock', qty: 1 }, { pending: true })).toMatchObject({ ok: true })
    })
    it('預購剩卡還沒定版時，只能撥手上現貨那部分', () => {
        const t = stock({ leftover: 3, onHand: 2, ruten: 1 })
        expect(allotLimit(t)).toBe(4)
        expect(allotLimit(t, false)).toBe(1)
        expect(planInventoryOp(t, { kind: 'allot', qty: 2 }, { leftoverUsable: false })).toMatchObject({ ok: false, error: '最多只能撥 1 張（預購剩卡要等價格定版才能撥）' })
        // 已經撥出的超過手上現貨：一張都不能再撥
        expect(allotLimit(stock({ leftover: 3, onHand: 1, ruten: 2 }), false)).toBe(0)
    })
    it('撥回：全部撥回才清掉導出標記，撥回一部分不清', () => {
        expect(planInventoryOp(s, { kind: 'return', qty: 1 })).toMatchObject({ ok: true, next: { ruten: 3 }, clearExported: false })
        expect(planInventoryOp(s, { kind: 'return', qty: 4 })).toMatchObject({ ok: true, next: { ruten: 0 }, clearExported: true })
        expect(planInventoryOp(s, { kind: 'return', qty: 5 })).toMatchObject({ ok: false, error: '在露天只有 4 張' })
    })
    it('記露天賣出：在露天轉成已賣，還能賣不變；賣光（露天自動下架）清掉導出標記', () => {
        const r = planInventoryOp(s, { kind: 'sold', qty: 4 })
        expect(r).toEqual({ ok: true, next: { onHand: 2, ruten: 0, sold: 5 }, clearExported: true, markExported: false })
        expect(planInventoryOp(s, { kind: 'sold', qty: 1 })).toMatchObject({ ok: true, clearExported: false })
        if (r.ok) expect(available({ ...s, ...r.next })).toBe(available(s))
        expect(planInventoryOp(s, { kind: 'sold', qty: 5 })).toMatchObject({ ok: false })
    })
    it('更正露天已賣：張數回到在露天，補上導出標記', () => {
        expect(planInventoryOp(s, { kind: 'unsell', qty: 1 })).toMatchObject({ ok: true, next: { ruten: 5, sold: 0 }, clearExported: false, markExported: true })
        expect(planInventoryOp(s, { kind: 'unsell', qty: 2 })).toMatchObject({ ok: false, error: '露天已賣只有 1 張' })
    })
    it('補貨與扣減手上現貨', () => {
        expect(planInventoryOp(s, { kind: 'restock', qty: 3 })).toMatchObject({ ok: true, next: { onHand: 5 } })
        expect(planInventoryOp(s, { kind: 'deduct', qty: 1 })).toMatchObject({ ok: true, next: { onHand: 1 } })
        // 還能賣只有 1：手上現貨雖然有 2，也只能扣 1
        expect(planInventoryOp(s, { kind: 'deduct', qty: 2 })).toMatchObject({ ok: false })
        expect(planInventoryOp(stock({ onHand: 999 }), { kind: 'restock', qty: 1 })).toMatchObject({ ok: false })
    })
    it('張數要是 1 以上的整數', () => {
        for (const qty of [0, -1, 1.5, Number.NaN, 1000]) expect(planInventoryOp(s, { kind: 'restock', qty })).toMatchObject({ ok: false })
    })
})
