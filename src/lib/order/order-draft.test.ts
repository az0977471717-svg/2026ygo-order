import { describe, expect, it } from 'vitest'
import { buildDraft, DRAFT_TTL_MS, restoreDraft } from './order-draft'

const now = 1_800_000_000_000
const any99 = () => 99
const raw = (over: object = {}) => JSON.stringify({ qtyMap: { 1: 2, 5: 1 }, phase: 'OPEN', savedAt: now - 1000, ...over })

describe('buildDraft', () => {
    it('只存有選的品項，沒選回傳 null', () => {
        expect(buildDraft({ 1: 2, 2: 0 }, 'OPEN', now)).toEqual({ qtyMap: { 1: 2 }, phase: 'OPEN', savedAt: now })
        expect(buildDraft({ 1: 0 }, 'OPEN', now)).toBeNull()
        expect(buildDraft({}, 'OPEN', now)).toBeNull()
    })
})

describe('restoreDraft', () => {
    it('同階段、一天內：還原', () => {
        expect(restoreDraft(raw(), 'OPEN', any99, now)).toEqual({ 1: 2, 5: 1 })
    })
    it('階段變了不還原（預購選的卡不變成加購）', () => {
        expect(restoreDraft(raw(), 'ADDON', any99, now)).toBeNull()
    })
    it('超過一天、時間在未來、壞掉的內容：不還原', () => {
        expect(restoreDraft(raw({ savedAt: now - DRAFT_TTL_MS - 1 }), 'OPEN', any99, now)).toBeNull()
        expect(restoreDraft(raw({ savedAt: now + 3_600_000 }), 'OPEN', any99, now)).toBeNull()
        expect(restoreDraft('{not json', 'OPEN', any99, now)).toBeNull()
        expect(restoreDraft(null, 'OPEN', any99, now)).toBeNull()
    })
    it('依現在能選的張數調低，不能選的拿掉；全部不能選就不還原', () => {
        const max = (skuId: number) => (skuId === 1 ? 1 : 0)
        expect(restoreDraft(raw(), 'OPEN', max, now)).toEqual({ 1: 1 })
        expect(restoreDraft(raw(), 'OPEN', () => 0, now)).toBeNull()
    })
    it('不合法的張數略過', () => {
        expect(restoreDraft(raw({ qtyMap: { 1: -1, 2: 1.5, x: 3, 3: 2 } }), 'OPEN', any99, now)).toEqual({ 3: 2 })
    })
})
