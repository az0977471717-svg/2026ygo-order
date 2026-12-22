import { describe, expect, it } from 'vitest'
import { losesOf, parseRarityName, planRarityDelete, planRarityRename, type RenameSku } from './rarity-rename'

const sku = (id: number, rarity: string, extra: Partial<RenameSku> = {}): RenameSku => ({
    id,
    rarity,
    tickets: 0,
    referencePrice: null,
    rutenPrice: null,
    rutenImageUrl: null,
    pulledQty: null,
    ...extra,
})

describe('planRarityRename', () => {
    const cards = [
        { cardNumber: 'A-JP001', skus: [sku(1, 'SE'), sku(2, 'UR')] }, // 直接改名
        { cardNumber: 'A-JP002', skus: [sku(3, 'SE', { tickets: 2 })] }, // 有人訂，照改
        { cardNumber: 'A-JP003', skus: [sku(4, 'SE', { referencePrice: 300 }), sku(5, 'SER')] }, // 已有 SER、SE 沒人訂 → 刪 SE
        { cardNumber: 'A-JP004', skus: [sku(6, 'SE', { tickets: 1 }), sku(7, 'SER')] }, // 已有 SER、SE 有人訂 → 略過
        { cardNumber: 'A-JP005', skus: [sku(8, 'UR')] }, // 沒有 SE，不動
    ]

    it('改名、刪除重複、略過有人訂的重複分開列', () => {
        expect(planRarityRename(cards, 'SE', 'SER')).toEqual({
            rename: [
                { skuId: 1, cardNumber: 'A-JP001', tickets: 0 },
                { skuId: 3, cardNumber: 'A-JP002', tickets: 2 },
            ],
            merge: [{ skuId: 4, cardNumber: 'A-JP003', loses: ['定價'] }],
            blocked: [{ cardNumber: 'A-JP004', tickets: 1 }],
        })
    })

    it('名稱完全相同時什麼都不做；只差大小寫視為改名', () => {
        expect(planRarityRename(cards, 'SE', 'SE')).toEqual({ rename: [], merge: [], blocked: [] })
        expect(planRarityRename([{ cardNumber: 'X', skus: [sku(1, 'se')] }], 'se', 'SE').rename).toHaveLength(1)
    })
})

describe('losesOf', () => {
    it('列出刪除舊品項時會一起消失的設定', () => {
        expect(losesOf(sku(1, 'SE'))).toEqual([])
        expect(
            losesOf(sku(1, 'SE', { referencePrice: 1, rutenPrice: 2, rutenImageUrl: 'https://x/y.jpg', pulledQty: 0 }))
        ).toEqual(['定價', '露天價', '露天實卡照', '開出張數'])
    })
})

describe('parseRarityName', () => {
    it('去頭尾空白、保留大小寫，限制長度', () => {
        expect(parseRarityName(' SER ')).toEqual({ rarity: 'SER' })
        expect(parseRarityName('   ')).toEqual({ error: '請填寫稀有度' })
        expect(parseRarityName(123)).toEqual({ error: '請填寫稀有度' })
        expect('error' in parseRarityName('X'.repeat(21))).toBe(true)
    })
})

describe('planRarityDelete', () => {
    const cards = [
        { id: 11, cardNumber: 'A-JP001', skus: [sku(1, 'N', { pulledQty: 3 }), sku(2, 'UR')] }, // 還有 UR → 只刪 N
        { id: 12, cardNumber: 'A-JP002', skus: [sku(3, 'N')] }, // 只有 N → 整張刪
        { id: 13, cardNumber: 'A-JP003', skus: [sku(4, 'N', { tickets: 1 }), sku(5, 'UR')] }, // N 有人訂 → 略過
        { id: 14, cardNumber: 'A-JP004', skus: [sku(6, 'N', { tickets: 2 })] }, // 只有 N 但有人訂 → 略過，不刪卡
        { id: 15, cardNumber: 'A-JP005', skus: [sku(7, 'UR')] }, // 沒有 N，不動
    ]

    it('只刪稀有度、整張刪卡、有人訂略過分開列', () => {
        expect(planRarityDelete(cards, 'N')).toEqual({
            removeSku: [{ skuId: 1, cardNumber: 'A-JP001', loses: ['開出張數'] }],
            deleteCard: [{ cardId: 12, cardNumber: 'A-JP002', loses: [] }],
            blocked: [
                { cardNumber: 'A-JP003', tickets: 1 },
                { cardNumber: 'A-JP004', tickets: 2 },
            ],
        })
    })

    it('大小寫不同視為不同稀有度', () => {
        expect(planRarityDelete(cards, 'n')).toEqual({ removeSku: [], deleteCard: [], blocked: [] })
    })
})

describe('撥給過露天的稀有度不能刪', () => {
    it('刪除與合併都略過，並標出是露天的關係', () => {
        const cards = [{ id: 1, cardNumber: 'Z-001', skus: [sku(1, 'N', { rutenLocked: true }), sku(2, 'R')] }]
        expect(planRarityDelete(cards, 'N').blocked).toEqual([{ cardNumber: 'Z-001', tickets: 0, ruten: true }])
        expect(planRarityRename(cards, 'N', 'R').blocked).toEqual([{ cardNumber: 'Z-001', tickets: 0, ruten: true }])
    })
})
