import { describe, expect, it } from 'vitest'
import { matchExistingRarities, normalizeRarity, parseCardText, parseJsonCards, parseWikiText, rarityKey } from './card-import'

describe('normalizeRarity', () => {
    it('系統縮寫直接用（統一大寫）', () => {
        expect(normalizeRarity('ser')).toEqual({ rarity: 'SER', known: true })
    })

    it('英文、日文寫法轉成縮寫，忽略大小寫與空白', () => {
        expect(normalizeRarity('Secret').rarity).toBe('SER')
        expect(normalizeRarity('Prismatic Secret').rarity).toBe('PSER')
        expect(normalizeRarity('ウルトラレア').rarity).toBe('UR')
        expect(normalizeRarity('Quarter Century Secret').rarity).toBe('QCSER')
        expect(normalizeRarity("Collector's").rarity).toBe('CR')
    })

    it('不認得的保留原文並標記', () => {
        expect(normalizeRarity('Mystery')).toEqual({ rarity: 'Mystery', known: false })
    })
})

describe('同一種稀有度不重複建品項', () => {
    it('不同寫法視為同一個', () => {
        expect(rarityKey('Secret')).toBe(rarityKey('ser'))
    })

    it('沿用既有品項的寫法，並去除重複', () => {
        expect(matchExistingRarities(['Secret', 'SER', 'UR'], ['ser'])).toEqual(['ser', 'UR'])
    })
})

describe('parseWikiText', () => {
    const text = [
        '収録カードリスト',
        'IMPH-JP002 《太陽神の処刑人－マキュラ》 Super,Secret,Prismatic Secret',
        'IMPH-JP003 《太陽神の殺戮機－ギル・ガース》',
        'IMPH-JP030 《オーバーフレームのカード》 Ultra,Secret,Prismatic Secret(Overframe)',
        'IMPH-JPS01 《再録カード》 Ultra',
        'IMPH-JPP01 《プレミアムカード》 Ultra',
        'IMPH-JPT01 《トークン》',
    ].join('\r\n')

    it('解析卡號、卡名、稀有度', () => {
        const rows = parseWikiText(text)
        expect(rows.map((r) => r.cardNumber)).toEqual(['IMPH-JP002', 'IMPH-JP003', 'IMPH-JP030', 'IMPH-JPS01', 'IMPH-JPP01'])
        expect(rows[0]).toMatchObject({ name: '太陽神の処刑人－マキュラ', rarities: ['SR', 'SER', 'PSER'], unknownRarities: [] })
    })

    it('沒寫稀有度的是 Normal', () => {
        expect(parseWikiText(text)[1].rarities).toEqual(['N'])
    })

    it('括號內的 Overframe 當成獨立品項 OF', () => {
        expect(parseWikiText(text)[2].rarities).toEqual(['UR', 'SER', 'PSER', 'OF'])
    })

    it('Token（JPT）不匯入', () => {
        expect(parseWikiText(text).some((r) => r.cardNumber.includes('JPT'))).toBe(false)
    })

    it('同卡號合併，稀有度取聯集', () => {
        const rows = parseWikiText('AAAA-JP001 《卡》 Super\nAAAA-JP001 《卡》 Secret,Super')
        expect(rows).toHaveLength(1)
        expect(rows[0].rarities).toEqual(['SR', 'SER'])
    })
})

describe('parseJsonCards', () => {
    it('接受 ```json 區塊與欄位別名、稀有度字串', () => {
        const text = '整理如下：\n```json\n[{"卡號":"AAAA-JP001","日文名":"カード","中文名":"卡片","稀有度":"UR/SER"}]\n```'
        const rows = parseJsonCards(text)
        expect(rows).toEqual([
            { cardNumber: 'AAAA-JP001', name: 'カード', nameZh: '卡片', imageUrl: null, rarities: ['UR', 'SER'], unknownRarities: [] },
        ])
    })

    it('缺卡號或卡名的略過；不是 JSON 回傳 null', () => {
        expect(parseJsonCards('[{"cardNumber":"A"},{"name":"B"}]')).toEqual([])
        expect(parseJsonCards('沒有陣列')).toBeNull()
        expect(parseJsonCards('[壞掉的 json')).toBeNull()
    })
})

describe('parseCardText', () => {
    it('有 JSON 陣列用 JSON，否則當 wiki 文字', () => {
        expect(parseCardText('[{"cardNumber":"AAAA-JP001","name":"X","rarity":["SR"]}]').rows[0].rarities).toEqual(['SR'])
        expect(parseCardText('AAAA-JP001 《X》 Ultra').rows[0].rarities).toEqual(['UR'])
    })

    it('像卡片但格式不對的行列在 skipped；Token、標題不算', () => {
        const r = parseCardText(['収録カードリスト', 'AAAA-JP001 《X》 Ultra', 'AAAA-JP002 Y Super', 'AAAA-JPT01 《トークン》'].join('\n'))
        expect(r.rows.map((x) => x.cardNumber)).toEqual(['AAAA-JP001'])
        expect(r.skipped).toEqual(['AAAA-JP002 Y Super'])
        expect(r.jsonError).toBeNull()
    })

    it('JSON 缺卡號或卡名的列在 skipped', () => {
        const r = parseCardText('[{"cardNumber":"AAAA-JP001","name":"X"},{"cardNumber":"AAAA-JP002"}]')
        expect(r.rows).toHaveLength(1)
        expect(r.skipped[0]).toContain('第 2 筆缺少日文卡名')
    })

    it('JSON 格式錯誤回報第幾行、沒複製完整另外說明', () => {
        const broken = '```json\n[\n  {"cardNumber":"AAAA-JP001","name":"X"}\n  {"cardNumber":"AAAA-JP002","name":"Y"}\n]\n```'
        const r = parseCardText(broken)
        expect(r.rows).toEqual([])
        expect(r.jsonError).toContain('第 4 行附近')
        expect(parseCardText('[{"cardNumber":"AAAA-JP001","name":"X"},').jsonError).toContain('沒有複製到最後')
    })
})
