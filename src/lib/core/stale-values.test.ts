import { describe, expect, it } from 'vitest'
import { parseExpected, staleItems, staleMessage } from './stale-values'

const price = (v: number | null) => (v === null ? '未定價' : `$${v}`)

describe('parseExpected', () => {
    it('沒帶是 undefined、null 是沒有值、整數照收，其他不合格', () => {
        expect(parseExpected(undefined)).toBeUndefined()
        expect(parseExpected(null)).toBeNull()
        expect(parseExpected(300)).toBe(300)
        expect(parseExpected('300')).toBe('invalid')
        expect(parseExpected(1.5)).toBe('invalid')
    })
})

describe('staleItems', () => {
    const current = new Map<number, number | null>([
        [1, 300],
        [2, null],
    ])
    it('沒帶 expected 的不比對（舊版頁面照舊覆寫）', () => {
        expect(staleItems([{ skuId: 1 }], current)).toEqual([])
    })
    it('跟目前的值相同不算衝突；null 與查不到都當沒有值', () => {
        expect(staleItems([{ skuId: 1, expected: 300 }, { skuId: 2, expected: null }, { skuId: 3, expected: null }], current)).toEqual([])
    })
    it('載入後被改過的挑出來', () => {
        expect(staleItems([{ skuId: 1, expected: 200 }, { skuId: 2, expected: 100 }], current).map((i) => i.skuId)).toEqual([1, 2])
    })
})

describe('staleMessage', () => {
    it('列出你看到的與現在的值', () => {
        const current = new Map<number, number | null>([[1, 300]])
        const stale = [{ skuId: 1, expected: null }]
        expect(staleMessage(stale, current, () => 'JP001 SR', price)).toBe('以下品項剛被其他人改過，這次沒有儲存：JP001 SR（你看到：未定價，現在：$300）')
    })
})
