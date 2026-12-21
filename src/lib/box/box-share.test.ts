import { describe, expect, it } from 'vitest'
import { boxShareInfo, DEFAULT_OG_IMAGE } from './box-share'

const R2 = 'https://img.example.com'
const box = (over: Partial<Parameters<typeof boxShareInfo>[0]> = {}) => ({
    code: 'ABC1',
    name: '測試卡盒',
    status: 'OPEN',
    openAt: '2026-12-20T00:00:00.000Z',
    closeAt: '2026-12-25T13:00:00.000Z', // 台灣 12/25（五）21:00
    allocatedAt: null,
    leftoverClosedAt: null,
    cachedAt: '2026-12-21T00:00:00.000Z',
    cards: [{ imageUrl: 'https://www.yugioh-card.com/x.png' }, { imageUrl: `${R2}/boxes/1/c2-x.jpg` }],
    ...over,
})

describe('boxShareInfo', () => {
    it('預購中：標題帶盒名與代號、說明寫截單時間（台灣時間）', () => {
        const info = boxShareInfo(box(), R2)
        expect(info?.title).toBe('測試卡盒（ABC1）｜遊戲王群組預購')
        expect(info?.description).toBe('預購中，12/25（五）21:00 截單，點進來選卡')
    })

    it('縮圖只用本站 R2 的卡圖，沒有就用預設圖', () => {
        expect(boxShareInfo(box(), R2)?.image).toBe(`${R2}/boxes/1/c2-x.jpg`)
        expect(boxShareInfo(box(), `${R2}/`)?.image).toBe(`${R2}/boxes/1/c2-x.jpg`)
        expect(boxShareInfo(box({ cards: [{ imageUrl: 'https://other.com/a.jpg' }, { imageUrl: null }] }), R2)?.image).toBe(DEFAULT_OG_IMAGE)
        expect(boxShareInfo(box(), undefined)?.image).toBe(DEFAULT_OG_IMAGE)
    })

    it('還沒開放回 null（不洩漏盒名）', () => {
        expect(boxShareInfo(box({ openAt: '2026-12-22T00:00:00.000Z' }), R2)).toBeNull()
    })

    it('截單、剩卡加購、剩卡加購關閉各自的說明', () => {
        expect(boxShareInfo(box({ cachedAt: '2026-12-26T00:00:00.000Z' }), R2)?.description).toMatch('店長配卡中')
        expect(boxShareInfo(box({ status: 'ALLOCATING', allocatedAt: '2026-12-26T00:00:00.000Z' }), R2)?.description).toMatch('剩卡加購中')
        expect(
            boxShareInfo(box({ status: 'ALLOCATING', allocatedAt: '2026-12-26T00:00:00.000Z', leftoverClosedAt: '2026-12-27T00:00:00.000Z' }), R2)?.description
        ).toBe('配卡已公布，點進來看這盒的卡表')
    })
})
