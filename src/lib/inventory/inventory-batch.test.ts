import { describe, expect, it } from 'vitest'
import { batchAuditAfter, parseBatchItems, planBatch, type BatchCurrent } from './inventory-batch'

const at = new Date('2026-12-20T00:00:00Z')
const cur = (skuId: number, s: Partial<BatchCurrent>): [number, BatchCurrent] => [
    skuId,
    { leftover: 0, onHand: 0, lost: 0, sold: 0, shop: 0, listed: 0, exportedAt: null, label: `X-${skuId}`, ...s },
]

describe('parseBatchItems', () => {
    it('擋重複品項、空清單、補貨張數不合法；清除導出標記不用張數', () => {
        expect(parseBatchItems('restock', [{ skuId: 1, qty: 2 }, { skuId: 1, qty: 3 }])).toEqual({ ok: false, error: '品項重複' })
        expect(parseBatchItems('restock', []).ok).toBe(false)
        expect(parseBatchItems('restock', [{ skuId: 1, qty: 0 }]).ok).toBe(false)
        expect(parseBatchItems('restock', [{ skuId: 1, qty: 1000 }]).ok).toBe(false)
        expect(parseBatchItems('unlist', [{ skuId: 1 }])).toEqual({ ok: true, items: [{ skuId: 1, qty: 0 }] })
    })
    it('超過 500 項要分批', () => {
        const many = Array.from({ length: 501 }, (_, i) => ({ skuId: i + 1, qty: 1 }))
        expect(parseBatchItems('unlist', many)).toEqual({ ok: false, error: '一次最多 500 項，請分批' })
    })
})

describe('planBatch', () => {
    it('批次清除導出標記：導出張數歸 0、清導出時間，剩餘不變', () => {
        const r = planBatch('unlist', [{ skuId: 1, qty: 0 }, { skuId: 2, qty: 0 }], new Map([cur(1, { leftover: 3, listed: 3, exportedAt: at }), cur(2, { onHand: 2, listed: 1, exportedAt: at })]))
        expect(r.ok && r.total).toBe(4)
        expect(r.ok && r.changes.map((c) => [c.next.listed, c.exportedAt, c.next.onHand])).toEqual([[0, null, 0], [0, null, 2]])
    })
    it('補貨相加；不屬於這盒的品項整批擋下', () => {
        const ok = planBatch('restock', [{ skuId: 1, qty: 10 }], new Map([cur(1, { onHand: 2, listed: 2, exportedAt: at })]))
        expect(ok.ok && [ok.changes[0].next.onHand, ok.changes[0].exportedAt]).toEqual([12, at])
        const bad = planBatch('restock', [{ skuId: 1, qty: 1 }, { skuId: 9, qty: 1 }], new Map([cur(1, {})]))
        expect(bad).toEqual({ ok: false, error: '整批沒有儲存：品項 9 不屬於此卡盒' })
    })
    it('錯誤最多列 5 項', () => {
        const items = Array.from({ length: 7 }, (_, i) => ({ skuId: i + 1, qty: 1 }))
        const r = planBatch('restock', items, new Map())
        expect(!r.ok && r.error.endsWith('…等 7 項')).toBe(true)
    })
})

describe('batchAuditAfter', () => {
    it('一筆紀錄帶每項前後張數與送出編號', () => {
        const r = planBatch('restock', [{ skuId: 1, qty: 5 }], new Map([cur(1, { onHand: 2 })]))
        if (!r.ok) throw new Error(r.error)
        expect(batchAuditAfter('restock', r.changes, 'abcd-1234')).toEqual({ op: 'restock', rows: 1, qty: 5, items: { 1: { onHand: [2, 7] } }, requestId: 'abcd-1234' })
        const u = planBatch('unlist', [{ skuId: 1, qty: 0 }], new Map([cur(1, { listed: 3, exportedAt: at })]))
        if (!u.ok) throw new Error(u.error)
        expect(batchAuditAfter('unlist', u.changes, null)).toEqual({ op: 'unlist', rows: 1, qty: 3, items: { 1: { listed: [3, 0] } } })
    })
})
