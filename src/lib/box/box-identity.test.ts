import { describe, expect, it } from 'vitest'
import { boxGroup, cardPrefixMismatch, filterBoxes } from './box-identity'

const box = (over: Partial<Parameters<typeof boxGroup>[0]> = {}) => ({ code: 'IMPH', name: 'IMMORTAL PHOENIX', status: 'OPEN', ...over })

describe('boxGroup', () => {
    it('準備中、預購 / 加購、配卡中、剩卡加購都算進行中', () => {
        expect(boxGroup(box({ status: 'DRAFT' }))).toBe('ACTIVE')
        expect(boxGroup(box({ status: 'OPEN' }))).toBe('ACTIVE')
        expect(boxGroup(box({ status: 'ALLOCATING' }))).toBe('ACTIVE')
        expect(boxGroup(box({ status: 'ALLOCATING', allocatedAt: '2026-11-01' }))).toBe('ACTIVE')
    })
    it('剩卡停售、已結算算已結束', () => {
        expect(boxGroup(box({ status: 'ALLOCATING', allocatedAt: '2026-11-01', leftoverClosedAt: '2026-11-05' }))).toBe('ENDED')
        expect(boxGroup(box({ status: 'SETTLED' }))).toBe('ENDED')
    })
    it('已結團算已封存', () => {
        expect(boxGroup(box({ status: 'ARCHIVED', leftoverClosedAt: '2026-11-05' }))).toBe('ARCHIVED')
    })
})

describe('filterBoxes', () => {
    const boxes = [box(), box({ code: 'DUNE', name: '決鬥者包' })]
    it('依代號或名稱搜尋，不分大小寫', () => {
        expect(filterBoxes(boxes, 'imph').map((b) => b.code)).toEqual(['IMPH'])
        expect(filterBoxes(boxes, 'phoenix').map((b) => b.code)).toEqual(['IMPH'])
        expect(filterBoxes(boxes, ' 決鬥 ').map((b) => b.code)).toEqual(['DUNE'])
    })
    it('空字串回傳全部', () => {
        expect(filterBoxes(boxes, '  ')).toHaveLength(2)
    })
})

describe('cardPrefixMismatch', () => {
    it('有卡號以卡盒代號開頭就不提醒', () => {
        expect(cardPrefixMismatch('IMPH', ['IMPH-JP001', 'IMPH-JP002'])).toBeNull()
        expect(cardPrefixMismatch('imph', ['IMPH-JP001'])).toBeNull()
    })
    it('沒有一張符合時回傳讀到的開頭（多到少）', () => {
        expect(cardPrefixMismatch('IMPH', ['DUNE-JP001', 'DUNE-JP002', 'ROTA-JP001'])).toEqual(['DUNE', 'ROTA'])
    })
    it('代號沒有英文字母或沒有卡時不檢查', () => {
        expect(cardPrefixMismatch('1307', ['DUNE-JP001'])).toBeNull()
        expect(cardPrefixMismatch('IMPH', [])).toBeNull()
    })
})
