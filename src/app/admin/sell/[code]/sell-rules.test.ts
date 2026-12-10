import { describe, expect, it } from 'vitest'
import {
    allSkuIds,
    filterCards,
    fillQty,
    matchCard,
    parseQty,
    pickSummary,
    raritiesOf,
    stockSummary,
    timeError,
    toggleCard,
    toggleSku,
    type WizardCard,
} from './sell-rules'

const card = (id: number, cardNumber: string, rarities: [number, string][], over: Partial<WizardCard> = {}): WizardCard => ({
    id,
    cardNumber,
    name: `カード${id}`,
    nameZh: null,
    imageUrl: null,
    skus: rarities.map(([sid, rarity]) => ({ id: sid, rarity })),
    ...over,
})
const cards = [
    card(1, 'RV02-JP001', [[11, 'UR'], [12, 'SER']]),
    card(2, 'RV02-JP002', [[21, 'SR']], { nameZh: '測試卡' }),
    card(3, 'RV02-JP003', [[31, 'N']]),
]

describe('開團勾卡', () => {
    it('點稀有度切換', () => {
        expect([...toggleSku(new Set([11]), 11)]).toEqual([])
        expect([...toggleSku(new Set(), 11)]).toEqual([11])
    })
    it('點卡：全勾就全取消，部分勾就全勾', () => {
        expect([...toggleCard(new Set([11, 12]), cards[0])]).toEqual([])
        expect([...toggleCard(new Set([11]), cards[0])].sort()).toEqual([11, 12])
    })
    it('統計：卡數算有勾任一稀有度的', () => {
        expect(pickSummary(cards, new Set([11, 31]))).toEqual({ cardCount: 2, skuCount: 2, skippedSkuCount: 2 })
        expect(pickSummary(cards, new Set(allSkuIds(cards)))).toEqual({ cardCount: 3, skuCount: 4, skippedSkuCount: 0 })
    })
    it('搜尋卡號、日文、中文卡名；只看某些稀有度', () => {
        expect(filterCards(cards, 'jp002').map((c) => c.id)).toEqual([2])
        expect(filterCards(cards, '測試').map((c) => c.id)).toEqual([2])
        expect(filterCards(cards, '', new Set(['UR', 'N'])).map((c) => c.id)).toEqual([1, 3])
        expect(raritiesOf(cards)).toEqual(['UR', 'SER', 'SR', 'N'])
    })

    it('只打數字：找卡號編號相同的卡（15 → JP015，不是 JP115 / JP150）', () => {
        const c = (cardNumber: string) => ({ cardNumber, name: '', nameZh: null })
        expect(matchCard(c('RV02-JP015'), '15')).toBe(true)
        expect(matchCard(c('RV02-JP015'), '015')).toBe(true)
        expect(matchCard(c('RV02-JP115'), '15')).toBe(false)
        expect(matchCard(c('RV02-JP150'), '15')).toBe(false)
        expect(matchCard(c('RV02-JP015'), 'jp01')).toBe(true)
    })
})

describe('露天張數', () => {
    it('一鍵全填：指定的品項改成同一個張數，其他不動', () => {
        expect(fillQty({ 1: 3, 2: 0 }, [2, 3], 1)).toEqual({ 1: 3, 2: 1, 3: 1 })
        expect(fillQty({ 1: 3, 2: 1 }, [1, 2], 0)).toEqual({ 1: 0, 2: 0 })
    })

    it('輸入框文字轉張數', () => {
        expect(parseQty('3')).toBe(3)
        expect(parseQty('')).toBe(0)
        expect(parseQty('-1')).toBe(0)
        expect(parseQty('1.5')).toBe(0)
        expect(parseQty('5000')).toBe(999)
    })
    it('統計只算有張數的品項', () => {
        expect(stockSummary({ 11: 2, 12: 0, 21: 3 })).toEqual({ skuCount: 2, totalQty: 5 })
    })
})

describe('預購時間', () => {
    const now = new Date('2026-12-09T12:00:00')
    it('缺少、順序、已過', () => {
        expect(timeError('', '2026-12-20T22:00', now)).toBe('請填寫開放與截單時間')
        expect(timeError('2026-12-21T00:00', '2026-12-20T22:00', now)).toBe('截單時間必須晚於開放時間')
        expect(timeError('2026-12-01T00:00', '2026-12-08T00:00', now)).toBe('截單時間已經過了')
        expect(timeError('2026-12-10T12:00', '2026-12-20T22:00', now)).toBeNull()
    })
})
