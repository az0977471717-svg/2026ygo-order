import { describe, expect, it } from 'vitest'
import { filterCards } from './card-filter'

const cards = [
    { cardNumber: 'ABC-001', name: '青眼白龍', skus: [{ id: 1, rarity: 'UR' }, { id: 2, rarity: 'SE' }] },
    { cardNumber: 'ABC-002', name: '黑魔導', skus: [{ id: 3, rarity: 'N' }] },
]
const matchesName = (c: (typeof cards)[number], kw: string) => c.name.includes(kw)
const ids = (r: typeof cards) => r.flatMap((c) => c.skus.map((s) => s.id))

describe('filterCards', () => {
    it('不篩時全部列出', () => {
        expect(ids(filterCards(cards, { kw: '', rarities: [], pickedOnly: null, matchesName }))).toEqual([1, 2, 3])
    })
    it('關鍵字比對卡號或卡名', () => {
        expect(ids(filterCards(cards, { kw: 'abc-002', rarities: [], pickedOnly: null, matchesName }))).toEqual([3])
        expect(ids(filterCards(cards, { kw: '青眼', rarities: [], pickedOnly: null, matchesName }))).toEqual([1, 2])
    })
    it('稀有度只留符合的品項，沒有品項的卡拿掉', () => {
        expect(ids(filterCards(cards, { kw: '', rarities: ['SE'], pickedOnly: null, matchesName }))).toEqual([2])
    })
    it('只看已選：不帶關鍵字與稀有度時列出所有已選的卡', () => {
        const picked = { 2: 1, 3: 2 }
        expect(ids(filterCards(cards, { kw: '', rarities: [], pickedOnly: picked, matchesName }))).toEqual([2, 3])
        // 若同時帶了篩選就會被藏起來（所以畫面在只看已選時不帶篩選）
        expect(ids(filterCards(cards, { kw: '青眼', rarities: [], pickedOnly: picked, matchesName }))).toEqual([2])
    })
})
