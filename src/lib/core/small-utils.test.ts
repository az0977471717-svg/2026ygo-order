import { describe, expect, it } from 'vitest'
import { parseCardInput } from '../box/card-input'
import { cardName, cardNameMatches, displayName, memberDisplayName } from '../box/display-name'
import { groupIdsBy } from './group-ids'
import { runPool } from './pool'
import { rarityRank, sortRarities } from '../box/rarity'

describe('sortRarities', () => {
    it('常見稀有度由低到高，不認得的排最後並維持原順序', () => {
        expect(sortRarities(['SER', 'XX', 'N', 'YY', 'ur'], (r) => r)).toEqual(['N', 'ur', 'SER', 'XX', 'YY'])
        expect(rarityRank('OF')).toBeGreaterThan(rarityRank('PSER'))
    })
})

describe('groupIdsBy', () => {
    it('同一個值的 id 分在一組', () => {
        const items = [
            { skuId: 1, price: 100 },
            { skuId: 2, price: 100 },
            { skuId: 3, price: 200 },
        ]
        expect([...groupIdsBy(items, (i) => i.price, (i) => i.skuId)]).toEqual([
            [100, [1, 2]],
            [200, [3]],
        ])
    })
})

describe('顯示名稱', () => {
    it('玩家：有群組暱稱用暱稱', () => {
        expect(displayName({ groupNickname: '小明', lineDisplayName: 'Ming' })).toBe('小明')
        expect(displayName({ groupNickname: '', lineDisplayName: 'Ming' })).toBe('Ming')
        expect(memberDisplayName({ lineDisplayName: 'Ming', memberships: [] })).toBe('Ming')
        expect(memberDisplayName({ lineDisplayName: 'Ming', memberships: [{ groupNickname: '小明' }] })).toBe('小明')
    })

    it('卡片：有中文名用中文名；搜尋同時比對中日文、不分大小寫', () => {
        expect(cardName({ name: 'ブルーアイズ', nameZh: '青眼白龍' })).toBe('青眼白龍')
        expect(cardName({ name: 'ブルーアイズ', nameZh: null })).toBe('ブルーアイズ')
        expect(cardNameMatches({ name: 'Blue-Eyes', nameZh: '青眼白龍' }, 'blue')).toBe(true)
        expect(cardNameMatches({ name: 'Blue-Eyes', nameZh: '青眼白龍' }, '白龍')).toBe(true)
        expect(cardNameMatches({ name: 'Blue-Eyes', nameZh: null }, '黑')).toBe(false)
    })
})

describe('parseCardInput', () => {
    const valid = { cardNumber: ' AAAA-JP001 ', name: ' カード ', nameZh: '  ', imageUrl: '', rarities: ['SR', ' SR ', 'UR'] }

    it('去除空白、空中文名存 null、稀有度去重', () => {
        expect(parseCardInput(valid)).toEqual({
            input: { cardNumber: 'AAAA-JP001', name: 'カード', nameZh: null, imageUrl: null, rarities: ['SR', 'UR'] },
        })
    })

    it('必填欄位與格式錯誤回傳訊息', () => {
        expect(parseCardInput({ ...valid, cardNumber: '' })).toEqual({ error: '請填寫卡號' })
        expect(parseCardInput({ ...valid, rarities: [] })).toEqual({ error: '請選擇稀有度（至少一種）' })
        expect(parseCardInput({ ...valid, imageUrl: 'javascript:alert(1)' })).toEqual({ error: '卡圖需為 http(s) 網址' })
        expect(parseCardInput({ ...valid, rarities: 'SR' })).toEqual({ error: '稀有度格式錯誤' })
    })

    it('編輯時只驗證有傳的欄位', () => {
        expect(parseCardInput({ nameZh: '卡片' }, true)).toEqual({ input: { nameZh: '卡片' } })
    })
})

describe('runPool', () => {
    it('同時進行的數量不超過上限，全部都會處理', async () => {
        let running = 0
        let peak = 0
        const done: number[] = []
        await runPool([1, 2, 3, 4, 5, 6, 7], 3, async (n) => {
            running++
            peak = Math.max(peak, running)
            await new Promise((r) => setTimeout(r, 5))
            done.push(n)
            running--
        })
        expect(peak).toBe(3)
        expect(done.sort()).toEqual([1, 2, 3, 4, 5, 6, 7])
    })

    it('任何一個失敗整批就失敗', async () => {
        await expect(
            runPool([1, 2], 2, async (n) => {
                if (n === 2) throw new Error('boom')
            })
        ).rejects.toThrow('boom')
    })
})
