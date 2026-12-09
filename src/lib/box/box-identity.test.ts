import { describe, expect, it } from 'vitest'
import { cardPrefixMismatch } from './box-identity'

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
