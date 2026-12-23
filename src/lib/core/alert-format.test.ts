import { describe, expect, it } from 'vitest'
import { buildAlertContent, createRateLimiter, isDiscordWebhookUrl, sanitizeMessage, stripQuery } from './alert-format'

describe('isDiscordWebhookUrl', () => {
    it('接受標準 Discord Webhook 網址（含 ptb / canary / discordapp）', () => {
        expect(isDiscordWebhookUrl('https://discord.com/api/webhooks/123456789012345678/abcDEF_123-xyz')).toBe(true)
        expect(isDiscordWebhookUrl('https://discordapp.com/api/webhooks/1234567890/token_1')).toBe(true)
        expect(isDiscordWebhookUrl('https://canary.discord.com/api/webhooks/1234567890/token-1')).toBe(true)
        expect(isDiscordWebhookUrl('https://ptb.discord.com/api/webhooks/1234567890/token-1')).toBe(true)
    })

    it('拒絕非 Discord、http 或格式錯誤的網址', () => {
        expect(isDiscordWebhookUrl('')).toBe(false)
        expect(isDiscordWebhookUrl(undefined)).toBe(false)
        expect(isDiscordWebhookUrl('http://discord.com/api/webhooks/123/abc')).toBe(false)
        expect(isDiscordWebhookUrl('https://evil.example/api/webhooks/123/abc')).toBe(false)
        expect(isDiscordWebhookUrl('https://discord.com/api/webhooks/not-a-number/abc')).toBe(false)
    })
})

describe('stripQuery', () => {
    it('移除 query string 與 hash，只保留路徑', () => {
        expect(stripQuery('/api/auth/line/callback?code=secret&state=123#top')).toBe('/api/auth/line/callback')
        expect(stripQuery('/box/DBCB')).toBe('/box/DBCB')
        expect(stripQuery('')).toBeNull()
        expect(stripQuery(null)).toBeNull()
    })
})

describe('sanitizeMessage', () => {
    it('遮罩連線字串帳密、Bearer token，並防 @everyone 標記', () => {
        const raw = 'Failed connect postgresql://neondb_owner:SuperSecret123@ep-cool.neon.tech/neondb with Bearer eyJ123.abc @everyone'
        const out = sanitizeMessage(raw)
        expect(out).not.toContain('SuperSecret123')
        expect(out).not.toContain('neondb_owner')
        expect(out).not.toContain('eyJ123.abc')
        expect(out).toContain('postgresql://***@ep-cool.neon.tech/neondb')
        expect(out).toContain('Bearer ***')
        expect(out).not.toContain('@everyone')
    })

    it('過長訊息會被截斷', () => {
        const out = sanitizeMessage('a'.repeat(500), 100)
        expect(out.length).toBe(100)
        expect(out.endsWith('…')).toBe(true)
    })
})

describe('buildAlertContent', () => {
    it('組出含站名、來源、去參數路徑、代碼與摘要的通知內容', () => {
        const err = Object.assign(new Error('Can not reach database server'), { code: 'P1001', digest: '987654' })
        const { content, fingerprint } = buildAlertContent({
            siteName: '正式站',
            source: 'route',
            method: 'POST',
            path: '/api/box/DBCB/orders?debug=secret',
            routePath: '/api/box/[code]/orders',
            error: err,
            now: new Date('2026-12-23T02:30:00Z'),
        })
        expect(content).toContain('【正式站】')
        expect(content).toContain('POST /api/box/DBCB/orders')
        expect(content).not.toContain('debug=secret')
        expect(content).toContain('`P1001`')
        expect(content).toContain('`987654`')
        expect(content).toContain('2026/12/23 10:30:00')
        expect(fingerprint).toContain('P1001')
    })
})

describe('createRateLimiter', () => {
    it('冷卻時間內同一個錯誤只放行一次，過期後再放行', () => {
        const limiter = createRateLimiter(5 * 60_000, 3)
        expect(limiter.allow('err-a', 1000)).toBe(true)
        expect(limiter.allow('err-a', 2000)).toBe(false)
        expect(limiter.allow('err-b', 2000)).toBe(true)
        expect(limiter.allow('err-a', 1000 + 5 * 60_000)).toBe(true)
    })

    it('超過上限時自動回收最舊鍵值，不無限佔用記憶體', () => {
        const limiter = createRateLimiter(60_000, 2)
        limiter.allow('k1', 1000)
        limiter.allow('k2', 2000)
        limiter.allow('k3', 3000)
        expect(limiter.size()).toBe(2)
    })
})
