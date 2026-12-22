import { describe, expect, it } from 'vitest'
import { isOverAllocated, leftoverQty, pickBackfill, queueRoom, remainingReleased } from './leftover-math'

describe('leftoverQty：庫存張數', () => {
    it('沒有指定不遞補時與原本相同：沒人拿的卡先留給排隊的人', () => {
        expect(leftoverQty({ pulled: 5, allocated: 3, waiting: 0, released: 0 })).toBe(2)
        expect(leftoverQty({ pulled: 5, allocated: 3, waiting: 1, released: 0 })).toBe(1)
        expect(leftoverQty({ pulled: 5, allocated: 3, waiting: 5, released: 0 })).toBe(0)
        // 公布後調低張數，已配到超過開出張數
        expect(leftoverQty({ pulled: 2, allocated: 3, waiting: 1, released: 0 })).toBe(0)
    })

    it('代退不遞補：有人排隊也直接算庫存', () => {
        // 開出 5、配出 5、2 人排隊；代退 1 張不遞補 → 配到 4、剩卡 1
        expect(leftoverQty({ pulled: 5, allocated: 4, waiting: 2, released: 1 })).toBe(1)
    })

    it('指定不遞補的卡被買走後，不會變成給排隊的人', () => {
        expect(leftoverQty({ pulled: 5, allocated: 5, waiting: 2, released: 0 })).toBe(0)
    })

    it('同時有一般空位與指定不遞補：一般空位照樣留給排隊的人', () => {
        // 沒人拿 3 張，其中 1 張指定不遞補；排隊 1 人 → 留 1 張給他，剩卡 2
        expect(leftoverQty({ pulled: 6, allocated: 3, waiting: 1, released: 1 })).toBe(2)
        // 排隊 5 人 → 只有 2 張可以留，剩卡就是指定的那 1 張
        expect(leftoverQty({ pulled: 6, allocated: 3, waiting: 5, released: 1 })).toBe(1)
    })

    it('指定張數超過沒人拿的卡（例如之後調低開出張數）時以沒人拿的卡為上限', () => {
        expect(leftoverQty({ pulled: 4, allocated: 4, waiting: 2, released: 1 })).toBe(0)
    })
})

describe('queueRoom：開出張數增加時可以補給排隊的張數', () => {
    it('沒有指定不遞補：沒人拿的卡都可以補', () => {
        expect(queueRoom({ pulled: 6, allocated: 5, released: 0 })).toBe(1)
    })

    it('追加開盒：新開出的可以補，指定不遞補的那張不補', () => {
        // 原本開出 5、配到 4（代退 1 張不遞補），追加 1 張 → 開出 6
        expect(queueRoom({ pulled: 6, allocated: 4, released: 1 })).toBe(1)
    })

    it('指定的卡被買走後又追加：新開出的照常補給排隊的人', () => {
        expect(queueRoom({ pulled: 6, allocated: 5, released: 0 })).toBe(1)
    })
})

describe('queueRoom：扣掉露天與群內現貨賣掉用掉的預購剩卡', () => {
    it('露天拿的是指定不遞補的卡：空位不變（例 1：開出 5、配 2、指定不遞補 1、露天用掉 1）', () => {
        expect(queueRoom({ pulled: 5, allocated: 2, released: 1, rutenUsed: 1 })).toBe(2)
    })
    it('露天用掉的超過指定不遞補：超過的部分不能再配給排隊', () => {
        expect(queueRoom({ pulled: 5, allocated: 2, released: 1, rutenUsed: 2 })).toBe(1)
        expect(queueRoom({ pulled: 5, allocated: 2, released: 0, rutenUsed: 2 })).toBe(1)
    })
    it('不會變負數', () => {
        expect(queueRoom({ pulled: 3, allocated: 3, released: 0, rutenUsed: 2 })).toBe(0)
    })
})
describe('remainingReleased：重播操作紀錄', () => {
    it('代退不遞補 → 那張在露天賣掉、調低開出張數 1 → 再追加開盒 1：空位給排隊的群友', () => {
        // 開 2 張、2 人配到；代退 A 不遞補（剩卡 1 張留著）→ 調低 2→1 → 追加 1 張（開出 2）
        const released = remainingReleased([
            { kind: 'release', skuId: 1 },
            { kind: 'decrease', skuId: 1, qty: 1 },
        ])
        expect(released.get(1)).toBeUndefined()
        expect(queueRoom({ pulled: 2, allocated: 1, released: released.get(1) ?? 0 })).toBe(1)
    })
    it('調低張數超過不遞補的張數：扣到 0 為止，不影響其他品項', () => {
        const released = remainingReleased([
            { kind: 'release', skuId: 1 },
            { kind: 'release', skuId: 2 },
            { kind: 'decrease', skuId: 1, qty: 3 },
        ])
        expect(released.get(1)).toBeUndefined()
        expect(released.get(2)).toBe(1)
    })
    it('代退不遞補 +1，買走就抵掉', () => {
        const left = remainingReleased([
            { kind: 'release', skuId: 1 },
            { kind: 'release', skuId: 1 },
            { kind: 'release', skuId: 2 },
            { kind: 'sold', items: [{ skuId: 1, qty: 1 }] },
        ])
        expect(left.get(1)).toBe(1)
        expect(left.get(2)).toBe(1)
    })

    it('買的張數超過指定張數：歸零，不會變負數', () => {
        const left = remainingReleased([
            { kind: 'release', skuId: 1 },
            { kind: 'sold', items: [{ skuId: 1, qty: 3 }] },
        ])
        expect(left.has(1)).toBe(false)
    })

    it('指定之前買的現貨不影響', () => {
        const left = remainingReleased([
            { kind: 'sold', items: [{ skuId: 1, qty: 2 }] },
            { kind: 'release', skuId: 1 },
        ])
        expect(left.get(1)).toBe(1)
    })

    it('重新公布配卡：之前的指定全部失效', () => {
        const left = remainingReleased([{ kind: 'release', skuId: 1 }, { kind: 'reset' }, { kind: 'release', skuId: 2 }])
        expect(left.has(1)).toBe(false)
        expect(left.get(2)).toBe(1)
    })
})

describe('pickBackfill：公布後增加張數時挑要補的號碼牌', () => {
    const t = (id: number, skuId: number, ticketNo: number, userId: string) => ({ id, skuId, ticketNo, userId })

    it('依號碼牌先後挑，最多 take 位；同號碼牌依 id', () => {
        const waiting = [t(4, 1, 3, 'c'), t(2, 1, 1, 'a'), t(5, 1, 2, 'b'), t(3, 1, 1, 'd')]
        expect(pickBackfill(waiting, new Map([[1, 3]]), new Map())).toEqual([{ skuId: 1, ticketIds: [2, 3, 5] }])
    })

    it('跳過退過這張卡的玩家，由後面的人遞補；只排除該品項', () => {
        const waiting = [t(1, 1, 1, 'a'), t(2, 1, 2, 'b'), t(3, 2, 1, 'a')]
        const excluded = new Map([[1, new Set(['a'])]])
        expect(pickBackfill(waiting, new Map([[1, 1], [2, 1]]), excluded)).toEqual([
            { skuId: 1, ticketIds: [2] },
            { skuId: 2, ticketIds: [3] },
        ])
    })

    it('多品項混在一起各算各的，依 take 的品項順序回傳', () => {
        const waiting = [t(1, 1, 1, 'a'), t(2, 2, 1, 'a'), t(3, 2, 2, 'b'), t(4, 1, 2, 'b'), t(5, 2, 3, 'c')]
        expect(pickBackfill(waiting, new Map([[2, 2], [1, 1]]), new Map())).toEqual([
            { skuId: 2, ticketIds: [2, 3] },
            { skuId: 1, ticketIds: [1] },
        ])
    })

    it('沒人排隊、take 為 0 或不在 take 裡的品項不列', () => {
        const waiting = [t(1, 1, 1, 'a'), t(2, 3, 1, 'a')]
        expect(pickBackfill(waiting, new Map([[1, 0], [2, 2]]), new Map())).toEqual([])
    })

    it('排隊人數少於 take 時全部補上', () => {
        expect(pickBackfill([t(1, 1, 1, 'a')], new Map([[1, 5]]), new Map())).toEqual([{ skuId: 1, ticketIds: [1] }])
    })
})

describe('isOverAllocated：退卡後是不是超配', () => {
    it('開 1 張卻配給 2 人，退掉 1 張後剩 1 人＝剛好補回缺口，不遞補', () => {
        expect(isOverAllocated({ pulled: 1, allocatedAfter: 1 })).toBe(true)
    })
    it('配到的人比開出張數少才有空位遞補', () => {
        expect(isOverAllocated({ pulled: 2, allocatedAfter: 1 })).toBe(false)
    })
    it('退了還是比開出張數多也不遞補', () => {
        expect(isOverAllocated({ pulled: 1, allocatedAfter: 2 })).toBe(true)
    })
    it('沒填開出張數照原本規則', () => {
        expect(isOverAllocated({ pulled: null, allocatedAfter: 3 })).toBe(false)
    })
})
