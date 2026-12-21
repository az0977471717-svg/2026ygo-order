import { describe, expect, it } from 'vitest'
import { billTotals, computeBill, type BillTicket } from './bill'

const sku = (id: number, cardNumber: string, referencePrice: number | null, rarity = 'SR', nameZh: string | null = null) => ({
    id,
    rarity,
    referencePrice,
    card: { cardNumber, name: `日文${cardNumber}`, nameZh },
})

const ticket = (s: BillTicket['sku'], isAllocated = true, unitPriceSnapshot: number | null = null): BillTicket => ({ isAllocated, unitPriceSnapshot, sku: s })

describe('computeBill', () => {
    const a = sku(1, 'IMPH-JP002', 100, 'SR', '太陽神')
    const b = sku(2, 'IMPH-JP001', 50)
    const unpriced = sku(3, 'IMPH-JP003', null)

    it('配卡公布前：所有有效明細都算（預估金額）', () => {
        const bill = computeBill([ticket(a, false), ticket(a, false), ticket(b, false)], false)
        expect(bill.totalQty).toBe(3)
        expect(bill.total).toBe(250)
    })

    it('配卡公布後：只算配到的卡', () => {
        const bill = computeBill([ticket(a, true), ticket(a, false), ticket(b, false)], true)
        expect(bill.totalQty).toBe(1)
        expect(bill.total).toBe(100)
    })

    it('同品項合併成一列，依卡號排序，有中文名用中文名', () => {
        const bill = computeBill([ticket(a), ticket(b), ticket(a)], true)
        expect(bill.lines.map((l) => [l.cardNumber, l.qty, l.subtotal])).toEqual([
            ['IMPH-JP001', 1, 50],
            ['IMPH-JP002', 2, 200],
        ])
        expect(bill.lines[0].name).toBe('日文IMPH-JP001')
        expect(bill.lines[1].name).toBe('太陽神')
    })

    it('已結帳的卡用鎖定單價，和目前定價不同時分開列', () => {
        const bill = computeBill([ticket(a, true, 80), ticket(a, true)], true)
        expect(bill.lines.map((l) => [l.unitPrice, l.qty])).toEqual([
            [80, 1],
            [100, 1],
        ])
        expect(bill.total).toBe(180)
    })

    it('未定價的品項不計入總額，另外列出張數', () => {
        const bill = computeBill([ticket(a), ticket(unpriced), ticket(unpriced)], true)
        expect(bill.total).toBe(100)
        expect(bill.totalQty).toBe(3)
        expect(bill.unpricedQty).toBe(2)
        expect(bill.lines.find((l) => l.skuId === 3)?.subtotal).toBeNull()
    })

    it('沒有明細時全部為 0', () => {
        expect(computeBill([], true)).toEqual({ lines: [], totalQty: 0, total: 0, unpricedQty: 0 })
    })
})

describe('billTotals', () => {
    it('總額與未定價張數跟 computeBill 一致（含鎖定單價、未配到、未定價）', () => {
        const a = sku(1, 'JP001', 300)
        const b = sku(2, 'JP002', null)
        const tickets = [ticket(a), ticket(a, true, 250), ticket(a, false), ticket(b), ticket(b, false)]
        const flat = tickets.map((t) => ({ isAllocated: t.isAllocated, unitPriceSnapshot: t.unitPriceSnapshot, referencePrice: t.sku.referencePrice }))
        for (const published of [true, false]) {
            const full = computeBill(tickets, published)
            expect(billTotals(flat, published)).toEqual({ total: full.total, unpricedQty: full.unpricedQty })
        }
    })
})