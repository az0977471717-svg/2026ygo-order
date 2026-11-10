import { describe, expect, it } from 'vitest'
import { rankByQuery } from './use-jump-to-row'

const rows = [
    { skuId: 1, cardNumber: 'IMPH-JP015', name: '青眼白龍', nameJp: 'ブルーアイズ' },
    { skuId: 2, cardNumber: 'IMPH-JP150', name: '黑魔導', nameJp: 'ブラック・マジシャン' },
    { skuId: 3, cardNumber: 'IMPH-JP001', name: '015 紀念卡', nameJp: null },
    { skuId: 4, cardNumber: 'imph-jp015', name: '同卡號小寫', nameJp: null },
]

describe('rankByQuery', () => {
    it('卡號完全相同 → 結尾相同 → 包含 → 卡名包含，不重複', () => {
        expect(rankByQuery(rows, 'imph-jp015').map((r) => r.skuId)).toEqual([1, 4])
        // 結尾相同的 1、4 先，卡號都不含 015 的 2 排除，卡名含 015 的 3 最後
        expect(rankByQuery(rows, '015').map((r) => r.skuId)).toEqual([1, 4, 3])
        expect(rankByQuery(rows, 'jp1').map((r) => r.skuId)).toEqual([2])
    })

    it('卡名比對中文與日文、不分大小寫', () => {
        expect(rankByQuery(rows, '白龍').map((r) => r.skuId)).toEqual([1])
        expect(rankByQuery(rows, 'マジシャン').map((r) => r.skuId)).toEqual([2])
    })

    it('空白查詢回傳空陣列', () => {
        expect(rankByQuery(rows, '  ')).toEqual([])
    })
})
