import { describe, expect, it } from 'vitest'
import { PLAYER_WRITE_LIMIT, rateLimitKey, retryAfterSeconds } from './rate-limit-rules'

describe('速率限制規則', () => {
    it('上限只擋明顯異常（一分鐘 60 次）', () => {
        expect(PLAYER_WRITE_LIMIT).toBe(60)
    })

    it('鍵分開不同用途與帳號', () => {
        expect(rateLimitKey('player-write', 'u1')).toBe('player-write:u1')
        expect(rateLimitKey('player-write', 'u1')).not.toBe(rateLimitKey('player-write', 'u2'))
    })

    it('Retry-After 是到下一分鐘的秒數，至少 1 秒', () => {
        expect(retryAfterSeconds(new Date('2026-12-25T00:00:00Z'))).toBe(60)
        expect(retryAfterSeconds(new Date('2026-12-25T00:00:45Z'))).toBe(15)
        expect(retryAfterSeconds(new Date('2026-12-25T00:00:59.900Z'))).toBe(1)
    })
})
