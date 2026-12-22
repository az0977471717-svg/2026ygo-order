import { describe, expect, it } from 'vitest'
import { parseOpenAt, parseShopPrice, shopOpenBlock, shopPriceOf, shopState } from './shop-rules'

const now = new Date('2026-12-22T12:00:00Z')
const day = 86400000

describe('shopState', () => {
    it('準備中、預約、開放、停止', () => {
        expect(shopState(null, now)).toBe('DRAFT')
        expect(shopState({ status: 'DRAFT', openAt: null, leftoverClosedAt: null }, now)).toBe('DRAFT')
        expect(shopState({ status: 'OPEN', openAt: new Date(now.getTime() + day), leftoverClosedAt: null }, now)).toBe('SCHEDULED')
        expect(shopState({ status: 'OPEN', openAt: now, leftoverClosedAt: null }, now)).toBe('OPEN')
        expect(shopState({ status: 'OPEN', openAt: now, leftoverClosedAt: now }, now)).toBe('STOPPED')
    })
})

describe('shopOpenBlock', () => {
    it('沒有預購、預購封存：可以開', () => {
        expect(shopOpenBlock(null)).toBeNull()
        expect(shopOpenBlock({ status: 'ARCHIVED', allocatedAt: null, pricesLockedAt: null })).toBeNull()
    })
    it('預購還沒公布配卡、還沒定版：不能開', () => {
        expect(shopOpenBlock({ status: 'OPEN', allocatedAt: null, pricesLockedAt: null })).toContain('還沒公布配卡')
        expect(shopOpenBlock({ status: 'ALLOCATING', allocatedAt: now, pricesLockedAt: null })).toContain('定版後')
        expect(shopOpenBlock({ status: 'ALLOCATING', allocatedAt: now, pricesLockedAt: now })).toBeNull()
    })
})

describe('parseOpenAt', () => {
    it('沒給或過去的時間 = 現在；未來的是預約；超過 60 天擋下', () => {
        expect(parseOpenAt(null, now)).toEqual({ ok: true, openAt: now })
        expect(parseOpenAt('2026-12-01T00:00:00Z', now)).toEqual({ ok: true, openAt: now })
        expect(parseOpenAt('2026-12-25T00:00:00Z', now)).toEqual({ ok: true, openAt: new Date('2026-12-25T00:00:00Z') })
        expect(parseOpenAt(new Date(now.getTime() + 61 * day).toISOString(), now).ok).toBe(false)
        expect(parseOpenAt('abc', now).ok).toBe(false)
    })
})

describe('現貨價', () => {
    it('沒填沿用群友價', () => {
        expect(shopPriceOf(null, 100)).toBe(100)
        expect(shopPriceOf(80, 100)).toBe(80)
        expect(shopPriceOf(null, null)).toBeNull()
    })
    it('空白清掉、整數 0 ~ 999999', () => {
        expect(parseShopPrice('')).toEqual({ ok: true, value: null })
        expect(parseShopPrice(0)).toEqual({ ok: true, value: 0 })
        expect(parseShopPrice(-1).ok).toBe(false)
        expect(parseShopPrice(1.5).ok).toBe(false)
    })
})
