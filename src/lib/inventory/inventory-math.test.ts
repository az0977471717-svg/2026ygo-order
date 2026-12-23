import { describe, expect, it } from 'vitest'
import { available, groupBuyable, leftoverUsed, maxDeduct, needsRutenAdjust, planExport, planInventoryOp, sellLimit, type Stock } from './inventory-math'

const stock = (s: Partial<Stock> = {}): Stock => ({ leftover: 0, onHand: 0, lost: 0, sold: 0, shop: 0, listed: 0, ...s })

describe('共用池：目前剩餘與用掉的預購剩卡', () => {
    it('目前剩餘 = 預購剩卡 + 手上現貨 − 露天已賣 − 群內現貨已賣；導出張數不扣', () => {
        expect(available(stock({ leftover: 4, onHand: 2, sold: 1, shop: 2, listed: 5 }))).toBe(3)
    })
    it('用掉的只算露天已賣＋群內現貨已賣，先用手上現貨', () => {
        expect(leftoverUsed(stock({ leftover: 4, onHand: 2, sold: 1, listed: 4 }))).toBe(0)
        expect(leftoverUsed(stock({ leftover: 4, onHand: 2, sold: 1, shop: 3 }))).toBe(2)
    })
    it('群內現貨加購不超過預購剩卡，也不超過目前剩餘；露天掛著不影響', () => {
        expect(groupBuyable(stock({ leftover: 3, onHand: 1, listed: 4 }))).toBe(3)
        expect(groupBuyable(stock({ leftover: 3, onHand: 1, sold: 3 }))).toBe(1)
        expect(groupBuyable(stock({ onHand: 5 }))).toBe(0)
    })
    it('能賣的上限：預購剩卡還沒定版時只算手上現貨那部分', () => {
        const t = stock({ leftover: 3, onHand: 2, sold: 1, listed: 4 })
        expect(sellLimit(t)).toBe(4)
        expect(sellLimit(t, false)).toBe(1)
        expect(sellLimit(stock({ leftover: 3, onHand: 1, shop: 2 }), false)).toBe(0)
    })
    it('扣減最多整份庫存（開盒剩卡也能扣）', () => {
        expect(maxDeduct(stock({ leftover: 3, onHand: 2 }))).toBe(5)
        expect(maxDeduct(stock({ onHand: 5, sold: 4 }))).toBe(1)
        expect(maxDeduct(stock({ onHand: 4, shop: 3 }))).toBe(1)
        expect(maxDeduct(stock({ leftover: 2, lost: 2 }))).toBe(0)
    })
    it('剩卡損耗：從庫存扣、算進用掉的預購剩卡，第 1 步加購也扣掉', () => {
        const t = stock({ leftover: 3, onHand: 1, lost: 2, sold: 1 })
        expect(available(t)).toBe(1)
        expect(leftoverUsed(t)).toBe(2)
        expect(groupBuyable(t)).toBe(1)
        // 損耗之後再補貨：沒定版時能賣的手上現貨不受剩卡損耗影響
        expect(sellLimit(stock({ leftover: 2, onHand: 3, lost: 2 }), false)).toBe(3)
    })
    it('提醒：目前剩餘比導出張數少', () => {
        expect(needsRutenAdjust(stock({ onHand: 3, shop: 1, listed: 3 }))).toBe(true)
        expect(needsRutenAdjust(stock({ onHand: 3, shop: 1, listed: 2 }))).toBe(false)
        expect(needsRutenAdjust(stock({ onHand: 3 }))).toBe(false)
    })
})

describe('庫存操作', () => {
    const s = stock({ leftover: 2, onHand: 2, sold: 1, listed: 3 }) // 目前剩餘 3

    it('露天賣出：剩餘與導出張數一起扣，不會跳提醒', () => {
        const r = planInventoryOp(s, { kind: 'sold', qty: 1 })
        expect(r).toEqual({ ok: true, next: { onHand: 2, lost: 0, sold: 2, listed: 2 }, clearExported: false })
        if (r.ok) expect(needsRutenAdjust({ ...s, ...r.next })).toBe(false)
    })
    it('露天賣光：導出張數歸 0 清掉導出時間；導出張數最低 0', () => {
        expect(planInventoryOp(s, { kind: 'sold', qty: 3 })).toMatchObject({ ok: true, next: { listed: 0 }, clearExported: true })
        expect(planInventoryOp(stock({ onHand: 3, listed: 1 }), { kind: 'sold', qty: 2 })).toMatchObject({ ok: true, next: { listed: 0, sold: 2 } })
    })
    it('撞單：剩餘不夠就擋下，提示代為退卡或補貨', () => {
        const r = planInventoryOp(stock({ onHand: 1, shop: 1, listed: 1 }), { kind: 'sold', qty: 1 })
        expect(r).toMatchObject({ ok: false })
        if (!r.ok) expect(r.error).toContain('庫存 0 張，可能和群內撞單')
    })
    it('預購還沒公布配卡：不能記露天賣出（跟不能導出一致），其他操作不受影響', () => {
        expect(planInventoryOp(stock({ onHand: 3 }), { kind: 'sold', qty: 1 }, { pending: true })).toMatchObject({ ok: false, error: '這張卡在還沒公布配卡的預購裡，公布配卡後才能記露天賣出' })
        expect(planInventoryOp(stock({ onHand: 3 }), { kind: 'restock', qty: 1 }, { pending: true })).toMatchObject({ ok: true })
    })
    it('預購剩卡還沒定版：露天賣出只能記手上現貨那部分', () => {
        expect(planInventoryOp(stock({ leftover: 3, onHand: 1 }), { kind: 'sold', qty: 2 }, { leftoverUsable: false })).toMatchObject({
            ok: false,
            error: '最多只能記 1 張（開盒剩卡要等價格定版才能賣）',
        })
    })
    it('更正露天賣出：有導出標記才加回導出張數', () => {
        expect(planInventoryOp(s, { kind: 'unsell', qty: 1 }, { exported: true })).toEqual({ ok: true, next: { onHand: 2, lost: 0, sold: 0, listed: 4 }, clearExported: false })
        expect(planInventoryOp(stock({ onHand: 2, sold: 1 }), { kind: 'unsell', qty: 1 })).toMatchObject({ ok: true, next: { listed: 0 }, clearExported: false })
        expect(planInventoryOp(s, { kind: 'unsell', qty: 2 })).toMatchObject({ ok: false, error: '露天已賣只有 1 張' })
    })
    it('已調整：導出張數設成目前剩餘；剩 0 就清掉導出時間', () => {
        expect(planInventoryOp(stock({ onHand: 3, shop: 1, listed: 3 }), { kind: 'adjusted', qty: 0 })).toEqual({ ok: true, next: { onHand: 3, lost: 0, sold: 0, listed: 2 }, clearExported: false })
        expect(planInventoryOp(stock({ onHand: 1, shop: 1, listed: 1 }), { kind: 'adjusted', qty: 0 })).toMatchObject({ ok: true, next: { listed: 0 }, clearExported: true })
    })
    it('清除導出標記', () => {
        expect(planInventoryOp(s, { kind: 'unlist', qty: 0 })).toMatchObject({ ok: true, next: { listed: 0 }, clearExported: true })
    })
    it('補貨與扣減手上現貨，不動導出標記', () => {
        expect(planInventoryOp(s, { kind: 'restock', qty: 3 })).toMatchObject({ ok: true, next: { onHand: 5, listed: 3 }, clearExported: false })
        expect(planInventoryOp(stock({ onHand: 2 }), { kind: 'deduct', qty: 2 })).toMatchObject({ ok: true, next: { onHand: 0 }, clearExported: false })
        expect(planInventoryOp(stock({ onHand: 2, shop: 1 }), { kind: 'deduct', qty: 2 })).toMatchObject({ ok: false, error: '最多只能扣 1 張（庫存不能小於 0）' })
        // 超過手上現貨的部分記成剩卡損耗
        expect(planInventoryOp(stock({ leftover: 2, onHand: 1 }), { kind: 'deduct', qty: 3 })).toMatchObject({ ok: true, next: { onHand: 0, lost: 2 } })
        expect(planInventoryOp(stock({ leftover: 2, onHand: 1, lost: 1 }), { kind: 'deduct', qty: 3 })).toMatchObject({ ok: false })
        expect(planInventoryOp(stock({ onHand: 999 }), { kind: 'restock', qty: 1 })).toMatchObject({ ok: false })
    })
    it('張數要是 1 以上的整數（已調整、清除不用張數）', () => {
        for (const qty of [0, -1, 1.5, Number.NaN, 1000]) expect(planInventoryOp(s, { kind: 'restock', qty })).toMatchObject({ ok: false })
    })
})

describe('導出 CSV', () => {
    it('張數最多目前剩餘，不扣剩餘', () => {
        expect(planExport(stock({ onHand: 3, shop: 1 }), 2)).toEqual({ ok: true })
        expect(planExport(stock({ onHand: 3, shop: 1 }), 3)).toMatchObject({ ok: false, error: '最多只能導出 2 張（庫存）' })
    })
    it('預購還沒公布配卡不能導出', () => {
        expect(planExport(stock({ onHand: 3 }), 1, { pending: true })).toMatchObject({ ok: false })
    })
})
