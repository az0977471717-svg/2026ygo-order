import { describe, expect, it } from 'vitest'
import { newSubmissionKey, parsePendingSubmission, parseSubmissionKey, PENDING_TTL_MS, submissionItemsKey } from './submission'

describe('parseSubmissionKey', () => {
    it('沒帶 key（舊版頁面）回傳 null，照舊下單', () => {
        expect(parseSubmissionKey(undefined)).toBeNull()
        expect(parseSubmissionKey(null)).toBeNull()
        expect(parseSubmissionKey('')).toBeNull()
    })

    it('接受前端產生的 UUID', () => {
        const key = newSubmissionKey()
        expect(parseSubmissionKey(key)).toBe(key)
    })

    it('格式錯誤回傳 undefined', () => {
        expect(parseSubmissionKey(123)).toBeUndefined()
        expect(parseSubmissionKey('short')).toBeUndefined()
        expect(parseSubmissionKey("x'; DROP TABLE orders;--xxxxxxxx")).toBeUndefined()
        expect(parseSubmissionKey('a'.repeat(65))).toBeUndefined()
    })
})

describe('submissionItemsKey', () => {
    it('順序不同、同品項分開寫都視為相同內容', () => {
        const a = submissionItemsKey([
            { skuId: 12, qty: 1 },
            { skuId: 3, qty: 2 },
            { skuId: 12, qty: 1 },
        ])
        const b = submissionItemsKey([
            { skuId: 3, qty: 2 },
            { skuId: 12, qty: 2 },
        ])
        expect(a).toBe('3:2,12:2')
        expect(a).toBe(b)
    })

    it('張數不同視為不同內容', () => {
        expect(submissionItemsKey([{ skuId: 3, qty: 1 }])).not.toBe(submissionItemsKey([{ skuId: 3, qty: 2 }]))
    })
})

describe('newSubmissionKey', () => {
    it('沒有 randomUUID（http 區網連線）時也能產生合法的 key', () => {
        const original = crypto.randomUUID
        try {
            Object.defineProperty(crypto, 'randomUUID', { value: undefined, configurable: true })
            const key = newSubmissionKey()
            expect(parseSubmissionKey(key)).toBe(key)
            expect(newSubmissionKey()).not.toBe(key)
        } finally {
            Object.defineProperty(crypto, 'randomUUID', { value: original, configurable: true })
        }
    })
})

describe('parsePendingSubmission', () => {
    const now = Date.parse('2026-12-02T12:00:00+08:00')
    const key = '0f8fad5b-d9cb-469f-a165-70867728950e'
    const raw = (over: Record<string, unknown> = {}) => JSON.stringify({ key, qtyMap: { 976: 2 }, lastTicketNo: 11, savedAt: now - 60_000, ...over })

    it('讀回還沒確認成功的送出', () => {
        expect(parsePendingSubmission(raw(), now)).toEqual({ key, qtyMap: { 976: 2 }, lastTicketNo: 11, savedAt: now - 60_000 })
    })

    it('沒有、壞掉的 JSON、key 格式錯都當作沒有', () => {
        expect(parsePendingSubmission(null, now)).toBeNull()
        expect(parsePendingSubmission('{', now)).toBeNull()
        expect(parsePendingSubmission(raw({ key: 'bad' }), now)).toBeNull()
        expect(parsePendingSubmission(raw({ lastTicketNo: -1 }), now)).toBeNull()
    })

    it('超過 1 小時不還原', () => {
        expect(parsePendingSubmission(raw({ savedAt: now - PENDING_TTL_MS - 1 }), now)).toBeNull()
    })

    it('張數不合法的品項略過，全部不合法就當作沒有', () => {
        expect(parsePendingSubmission(raw({ qtyMap: { 976: 2, 977: 0, 978: -1, 979: 1.5 } }), now)?.qtyMap).toEqual({ 976: 2 })
        expect(parsePendingSubmission(raw({ qtyMap: { 977: 0 } }), now)).toBeNull()
    })
})
