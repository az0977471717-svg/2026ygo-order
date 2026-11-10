import { describe, expect, it } from 'vitest'
import { buildProgress, type ProgressBox, type ProgressStats } from './box-progress'

const now = new Date('2026-11-10T12:00:00+08:00')
const past = '2026-11-09T12:00:00+08:00'
const future = '2026-11-15T20:00:00+08:00'

const box = (over: Partial<ProgressBox> = {}): ProgressBox => ({ code: 'IMPH', status: 'OPEN', closeAt: future, allocatedAt: null, leftoverClosedAt: null, ...over })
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

    it('準備中有卡：下一步公開，同時說明不開團的路', () => {
        const b = box({ status: 'DRAFT' })
        expect(states(b, stats())).toMatchObject({ import: 'done', publish: 'current', close: 'todo' })
        expect(next(b, stats()).text).toContain('不開團')
    })

    it('準備中就算過了截止時間也不算截單', () => {
        expect(states(box({ status: 'DRAFT', closeAt: past }), stats()).close).toBe('todo')
    })

    it('預購中：目前階段是截單，定價還沒到', () => {
        expect(states(box(), stats())).toMatchObject({ publish: 'done', close: 'current', price: 'todo' })
    })

    it('截單後配卡前：下一步開盒配卡，定價可以先做', () => {
        expect(states(box({ closeAt: past }), stats())).toMatchObject({ close: 'done', allocate: 'current', price: 'optional' })
        expect(next(box({ closeAt: past }), stats()).href).toBe('/admin/opening/IMPH')
    })

    it('公布配卡後：分卡可做、定價定版是下一步', () => {
        const b = box({ status: 'ALLOCATING', closeAt: past, allocatedAt: past })
        expect(states(b, stats())).toMatchObject({ allocate: 'done', pick: 'optional', price: 'current' })
        expect(next(b, stats()).href).toBe('/admin/bills/IMPH')
    })

    it('定版後又有人訂到未定價的品項：警告', () => {
        const b = box({ status: 'ALLOCATING', closeAt: past, allocatedAt: past })
        const s = stats({ pricesLockedAt: past, unpricedOrderedSkuCount: 2 })
        expect(states(b, s).price).toBe('warn')
        expect(next(b, s).text).toContain('2 個品項')
    })

    it('全部完成：導向露天，封存維持可選', () => {
        const b = box({ status: 'ALLOCATING', closeAt: past, allocatedAt: past })
        const s = stats({ pricesLockedAt: past })
        expect(states(b, s)).toMatchObject({ price: 'done', leftover: 'optional', archive: 'optional' })
        expect(Object.values(states(b, s))).not.toContain('current')
        expect(next(b, s).href).toBe('/admin/ruten/IMPH')
    })

    it('封存：封存步驟完成，不標目前階段', () => {
        const s = states(box({ status: 'ARCHIVED', closeAt: past, allocatedAt: past }), stats({ pricesLockedAt: past }))
        expect(s.archive).toBe('done')
        expect(Object.values(s)).not.toContain('current')
    })
})
