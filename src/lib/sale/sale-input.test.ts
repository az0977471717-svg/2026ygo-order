import { describe, expect, it } from 'vitest'
import { parseSaleInput } from './sale-input'

const now = new Date('2026-12-09T00:00:00Z')
const preorder = (over: Record<string, unknown> = {}) => ({
    kind: 'PREORDER',
    openAt: '2026-12-10T04:00:00Z',
    closeAt: '2026-12-20T14:00:00Z',
    skuIds: [1, 2],
    ...over,
})

describe('parseSaleInput 開團賣單卡', () => {
    it('正常：去除重複品項，publish 只有 true 才算', () => {
        const r = parseSaleInput(preorder({ skuIds: [1, 2, 2], publish: 'yes' }), now)
        expect(r).toEqual({ input: { kind: 'PREORDER', openAt: new Date('2026-12-10T04:00:00Z'), closeAt: new Date('2026-12-20T14:00:00Z'), skuIds: [1, 2], publish: false } })
        expect(parseSaleInput(preorder({ publish: true }), now)).toMatchObject({ input: { publish: true } })
    })
    it('時間：缺少、順序錯、截單已過都擋', () => {
        expect(parseSaleInput(preorder({ openAt: '' }), now)).toEqual({ error: '請填寫開放與截單時間' })
        expect(parseSaleInput(preorder({ openAt: '2026-12-21T00:00:00Z' }), now)).toEqual({ error: '截單時間必須晚於開放時間' })
        expect(parseSaleInput(preorder({ openAt: '2026-12-01T00:00:00Z', closeAt: '2026-12-08T00:00:00Z' }), now)).toEqual({ error: '截單時間已經過了，請重新選擇' })
    })
    it('品項：至少一個、必須是正整數 id', () => {
        expect(parseSaleInput(preorder({ skuIds: [] }), now)).toEqual({ error: '請至少選一張要賣的卡' })
        expect(parseSaleInput(preorder({ skuIds: [1, '2'] }), now)).toEqual({ error: '品項格式錯誤' })
        expect(parseSaleInput(preorder({ skuIds: [0] }), now)).toEqual({ error: '品項格式錯誤' })
    })
})

describe('parseSaleInput 直接上露天', () => {
    it('正常：張數 0 也保留（不上架）', () => {
        expect(parseSaleInput({ kind: 'STOCK', items: [{ skuId: 1, qty: 2 }, { skuId: 2, qty: 0 }] }, now)).toEqual({
            input: { kind: 'STOCK', items: [{ skuId: 1, qty: 2 }, { skuId: 2, qty: 0 }] },
        })
    })
    it('張數範圍、重複品項、全部 0 都擋', () => {
        expect(parseSaleInput({ kind: 'STOCK', items: [{ skuId: 1, qty: 1000 }] }, now)).toEqual({ error: '張數需為 0 ~ 999 的整數' })
        expect(parseSaleInput({ kind: 'STOCK', items: [{ skuId: 1, qty: 1.5 }] }, now)).toEqual({ error: '張數需為 0 ~ 999 的整數' })
        expect(parseSaleInput({ kind: 'STOCK', items: [{ skuId: 1, qty: 1 }, { skuId: 1, qty: 2 }] }, now)).toEqual({ error: '同一個品項重複了' })
        expect(parseSaleInput({ kind: 'STOCK', items: [{ skuId: 1, qty: 0 }] }, now)).toEqual({ error: '請至少填一個品項的張數' })
    })
})

it('沒有用途', () => {
    expect(parseSaleInput({}, now)).toEqual({ error: '請選擇要開團還是直接上露天' })
    expect(parseSaleInput(null, now)).toEqual({ error: '請選擇要開團還是直接上露天' })
})
