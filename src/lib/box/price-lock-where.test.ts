import { describe, expect, it } from 'vitest'
import { unpricedNeededWhere } from './price-lock-where'

describe('unpricedNeededWhere', () => {
    it('公布配卡前：有人訂的品項都要定價', () => {
        expect(unpricedNeededWhere(7, false).sku).toEqual({ tickets: { some: { status: 'ACTIVE', order: { saleId: 7 } } } })
    })
    it('公布配卡後：只算有配到卡的品項', () => {
        expect(unpricedNeededWhere(7, true).sku).toEqual({ tickets: { some: { status: 'ACTIVE', isAllocated: true, order: { saleId: 7 } } } })
    })
})
