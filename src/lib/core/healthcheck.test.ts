import { describe, expect, it, vi } from 'vitest'
import { buildHealthcheckPingUrl, pingHealthcheck } from './healthcheck'

describe('buildHealthcheckPingUrl', () => {
    it('合法的 https 網址回傳標準 ping 網址，fail 加上 /fail', () => {
        const base = 'https://hc-ping.com/11111111-2222-3333-4444-555555555555'
        expect(buildHealthcheckPingUrl(base, 'ok')).toBe(base)
        expect(buildHealthcheckPingUrl(`${base}/`, 'ok')).toBe(base)
        expect(buildHealthcheckPingUrl(`${base}/`, 'fail')).toBe(`${base}/fail`)
    })

    it('拒絕空值、非 https 或帶帳密的網址', () => {
        expect(buildHealthcheckPingUrl('', 'ok')).toBeNull()
        expect(buildHealthcheckPingUrl(undefined, 'ok')).toBeNull()
        expect(buildHealthcheckPingUrl('http://hc-ping.com/abc', 'ok')).toBeNull()
        expect(buildHealthcheckPingUrl('https://user:pass@hc-ping.com/abc', 'ok')).toBeNull()
        expect(buildHealthcheckPingUrl('not-a-url', 'ok')).toBeNull()
    })
})

describe('pingHealthcheck', () => {
    it('未設定網址時不發送請求並回傳 false', async () => {
        const spy = vi.fn()
        expect(await pingHealthcheck(undefined, 'ok', spy)).toBe(false)
        expect(spy).not.toHaveBeenCalled()
    })

    it('成功回應回傳 true，HTTP 錯誤或網路例外只記 log 不拋錯', async () => {
        const okFetch = vi.fn().mockResolvedValue(new Response('OK', { status: 200 }))
        expect(await pingHealthcheck('https://hc-ping.com/test-id', 'ok', okFetch)).toBe(true)
        expect(okFetch).toHaveBeenCalledWith(
            'https://hc-ping.com/test-id',
            expect.objectContaining({ method: 'GET', cache: 'no-store' })
        )

        const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
        try {
            const failFetch = vi.fn().mockResolvedValue(new Response('err', { status: 500 }))
            expect(await pingHealthcheck('https://hc-ping.com/test-id', 'fail', failFetch)).toBe(false)

            const throwFetch = vi.fn().mockRejectedValue(new Error('network down'))
            expect(await pingHealthcheck('https://hc-ping.com/test-id', 'ok', throwFetch)).toBe(false)
        } finally {
            errSpy.mockRestore()
        }
    })
})
