import { describe, expect, it } from 'vitest'
import { cardSerial, inCardRange, parseCardRange } from './card-range'

describe('cardSerial', () => {
    it('取卡號最後一段數字', () => {
        expect(cardSerial('MVB1-JP018')).toBe(18)
        expect(cardSerial('JP018')).toBe(18)
        expect(cardSerial(' 7 ')).toBe(7)
        expect(cardSerial('ABC')).toBeNull()
        expect(cardSerial('')).toBeNull()
    })
})

describe('parseCardRange', () => {
    it('兩格、一格、顛倒、沒數字', () => {
        expect(parseCardRange('18', 'JP030')).toEqual([18, 30])
        expect(parseCardRange('JP018', '')).toEqual([18, 18])
        expect(parseCardRange('', '5')).toEqual([5, 5])
        expect(parseCardRange('30', '18')).toEqual([18, 30])
        expect(parseCardRange('', 'abc')).toBeNull()
    })
})

describe('inCardRange', () => {
    it('包含頭尾，沒數字的卡號不算', () => {
        expect(inCardRange('MVB1-JP018', [18, 30])).toBe(true)
        expect(inCardRange('MVB1-JP030', [18, 30])).toBe(true)
        expect(inCardRange('MVB1-JP031', [18, 30])).toBe(false)
        expect(inCardRange('PROMO', [1, 99])).toBe(false)
    })
})
