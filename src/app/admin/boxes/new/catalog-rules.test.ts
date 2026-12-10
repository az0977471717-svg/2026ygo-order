import { describe, expect, it } from 'vitest'
import { cardPrefix, chunk, codeFromQuery, findDuplicate, guessCode, nextFreeCode, progressPercent, rowsSummary } from './catalog-rules'

const row = (cardNumber: string, rarities = ['N'], unknownRarities: string[] = []) => ({ cardNumber, rarities, unknownRarities })

describe('代號由系統決定', () => {
    it('wiki 略號優先，其次卡表最多的卡號開頭，最後是查詢打的簡稱', () => {
        expect(guessCode('RV02', [row('XX01-JP001')], 'abc')).toBe('RV02')
        expect(guessCode(null, [row('rv02-JP001'), row('RV02-JP002'), row('RV02-P01')], 'abc')).toBe('RV02')
        expect(guessCode(null, [], 'imph')).toBe('IMPH')
        expect(guessCode('有空白 的', [], '日文名稱')).toBeNull()
    })

    it('卡號開頭取最多的', () => {
        expect(cardPrefix([row('A-1'), row('B-1'), row('B-2')])).toBe('B')
        expect(cardPrefix([])).toBeNull()
    })

    it('手動填：代號就是查詢的簡稱轉大寫，格式不對回傳 null', () => {
        expect(codeFromQuery(' xyz99 ')).toBe('XYZ99')
        expect(codeFromQuery('RARITY COLLECTION')).toBeNull()
    })
})

describe('代號重複', () => {
    const boxes = [
        { code: 'RV02', name: 'RARITY COLLECTION II' },
        { code: 'RV02-2', name: '別的' },
    ]
    it('名稱相同（不分大小寫、全半形）= 同一盒', () => {
        expect(findDuplicate('rv02', 'Rarity Collection Ⅱ'.replace('Ⅱ', 'II'), boxes)?.kind).toBe('same')
    })
    it('名稱不同 = 別盒，自動編號跳過用過的', () => {
        const d = findDuplicate('RV02', 'RARITY COLLECTION II（再販）', boxes)
        expect(d?.kind).toBe('other')
        expect(d?.next).toBe('RV02-3')
    })
    it('沒重複回傳 null', () => {
        expect(findDuplicate('IMPH', 'x', boxes)).toBeNull()
    })
    it('自動編號不超過 32 字', () => {
        const long = 'A'.repeat(32)
        expect(nextFreeCode(long, [long])).toBe('A'.repeat(30) + '-2')
    })
})

describe('卡表摘要與進度', () => {
    it('幾張卡、幾個品項、不認得的稀有度', () => {
        expect(rowsSummary([row('A-1', ['UR', 'SER']), row('A-2', ['N', 'QCX'], ['QCX'])])).toEqual({ cards: 2, items: 4, unknown: ['QCX'] })
    })
    it('分批', () => {
        expect(chunk([1, 2, 3], 2)).toEqual([[1, 2], [3]])
    })
    it('進度百分比', () => {
        expect(progressPercent('create')).toBe(5)
        expect(progressPercent('zh', 0, 80)).toBe(10)
        expect(progressPercent('zh', 40, 80)).toBe(48)
        expect(progressPercent('zh', 0, 0)).toBe(85)
        expect(progressPercent('done')).toBe(100)
    })
})
