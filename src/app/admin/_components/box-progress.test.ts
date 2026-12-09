import { describe, expect, it } from 'vitest'
import { buildProgress, type ProgressBox, type ProgressStats } from './box-progress'

const now = new Date('2026-11-10T12:00:00+08:00')
const past = '2026-11-09T12:00:00+08:00'
const future = '2026-11-15T20:00:00+08:00'

const box = (over: Partial<ProgressBox> = {}): ProgressBox => ({ code: 'IMPH', status: 'OPEN', openAt: past, closeAt: future, allocatedAt: null, leftoverClosedAt: null, ...over })
const stats = (over: Partial<ProgressStats> = {}): ProgressStats => ({ cardCount: 120, pricesLockedAt: null, unpricedOrderedSkuCount: 0, ...over })

// 步驟狀態縮寫成一個字串方便比對：key=state
const states = (b: ProgressBox, s: ProgressStats) =>
    Object.fromEntries(buildProgress(b, s, now).steps.map((x) => [x.key, x.state]))
const next = (b: ProgressBox, s: ProgressStats) => buildProgress(b, s, now).next

describe('buildProgress', () => {
    it('空卡盒：先匯入卡表', () => {
        const b = box({ status: 'DRAFT' })
        expect(states(b, stats({ cardCount: 0 })).import).toBe('current')
        expect(next(b, stats({ cardCount: 0 })).href).toBe('/admin/settings/IMPH#import')
    })

    it('準備中有卡：下一步公開', () => {
        const b = box({ status: 'DRAFT' })
        expect(states(b, stats())).toMatchObject({ import: 'done', publish: 'current', close: 'todo' })
        expect(next(b, stats()).href).toBe('/admin/settings/IMPH#publish')
    })

    it('還沒有販售（精靈做到一半）：回精靈繼續', () => {
        const b = box({ status: 'DRAFT', hasSale: false, kind: null, openAt: null, closeAt: null })
        expect(states(b, stats())).toEqual({ import: 'done', sale: 'current' })
        expect(next(b, stats()).href).toBe('/admin/boxes/new?box=IMPH')
        expect(states(b, stats({ cardCount: 0 }))).toEqual({ import: 'current', sale: 'todo' })
    })

    it('直接上露天：沒有開團步驟，下一步露天導出', () => {
        const b = box({ status: 'DRAFT', kind: 'STOCK', openAt: null, closeAt: null })
        expect(states(b, stats())).toEqual({ import: 'done', qty: 'done', ruten: 'current' })
        expect(next(b, stats()).href).toBe('/admin/ruten/IMPH')
    })

    it('準備中就算過了截止時間也不算截單', () => {
        expect(states(box({ status: 'DRAFT', closeAt: past }), stats()).close).toBe('todo')
    })

    it('預購中：目前階段是截單，定價還沒到', () => {
        expect(states(box(), stats())).toMatchObject({ publish: 'done', close: 'current', price: 'todo' })
    })

    it('已公開但還沒到開放時間：公開預購不打勾、標等待開放，下一步說明開放時間', () => {
        const b = box({ openAt: '2026-11-12T20:00:00+08:00' })
        expect(states(b, stats())).toMatchObject({ import: 'done', publish: 'scheduled', close: 'todo' })
        expect(Object.values(states(b, stats()))).not.toContain('current')
        expect(next(b, stats()).title).toBe('等待開放')
        expect(next(b, stats()).text).toContain('11/12')
    })

    it('主線只有必做的 5 步，分卡、露天、封存不在主線', () => {
        expect(Object.keys(states(box(), stats()))).toEqual(['import', 'publish', 'close', 'allocate', 'price'])
    })

    it('截單後配卡前：下一步開盒配卡，定價可以先做', () => {
        expect(states(box({ closeAt: past }), stats())).toMatchObject({ close: 'done', allocate: 'current', price: 'early' })
        expect(next(box({ closeAt: past }), stats()).href).toBe('/admin/opening/IMPH')
    })

    it('公布配卡後：定價定版是下一步', () => {
        const b = box({ status: 'ALLOCATING', closeAt: past, allocatedAt: past })
        expect(states(b, stats())).toMatchObject({ allocate: 'done', price: 'current' })
        expect(next(b, stats()).href).toBe('/admin/bills/IMPH')
    })

    it('定版後又有人訂到未定價的品項：警告', () => {
        const b = box({ status: 'ALLOCATING', closeAt: past, allocatedAt: past })
        const s = stats({ pricesLockedAt: past, unpricedOrderedSkuCount: 2 })
        expect(states(b, s).price).toBe('warn')
        expect(next(b, s).title).toContain('2 個品項')
        expect(next(b, s).tone).toBe('warn')
    })

    it('全部完成：主線全部打勾，導向露天', () => {
        const b = box({ status: 'ALLOCATING', closeAt: past, allocatedAt: past })
        const s = stats({ pricesLockedAt: past })
        expect(Object.values(states(b, s)).every((x) => x === 'done')).toBe(true)
        expect(Object.values(states(b, s))).not.toContain('current')
        expect(next(b, s).href).toBe('/admin/ruten/IMPH')
    })

    it('封存：不標目前這一步，下一步說明已封存', () => {
        const b = box({ status: 'ARCHIVED', closeAt: past, allocatedAt: past })
        const s = states(b, stats({ pricesLockedAt: past }))
        expect(Object.values(s)).not.toContain('current')
        expect(next(b, stats({ pricesLockedAt: past })).tone).toBe('archived')
    })
})
