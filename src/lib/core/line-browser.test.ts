import { describe, expect, it } from 'vitest'
import { externalBrowserUrl, isLineInApp, LINE_REDIRECT_SCRIPT, stripExternalParam } from './line-browser'

const LINE_IOS =
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Safari Line/14.10.0'
const LINE_ANDROID =
    'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/126.0 Mobile Safari/537.36 Line/14.10.0/IAB'
const SAFARI = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1'
// 名字裡有 line 但不是 LINE App 的瀏覽器不能誤判
const OTHER = 'Mozilla/5.0 (Linux; Android 14) Chrome/126.0 Mobile Safari/537.36 Online/2.0'

describe('isLineInApp', () => {
    it('認得 iPhone 與 Android 的 LINE，不誤判其他瀏覽器', () => {
        expect(isLineInApp(LINE_IOS)).toBe(true)
        expect(isLineInApp(LINE_ANDROID)).toBe(true)
        expect(isLineInApp(SAFARI)).toBe(false)
        expect(isLineInApp(OTHER)).toBe(false)
    })
})

describe('externalBrowserUrl', () => {
    it('在 LINE 裡加上參數，保留原本的路徑與參數', () => {
        expect(externalBrowserUrl('https://x.test/box/IMPH?a=1#top', LINE_IOS)).toBe('https://x.test/box/IMPH?a=1&openExternalBrowser=1#top')
    })
    it('已經帶參數（LINE 沒接手）不再跳，避免無限重新整理', () => {
        expect(externalBrowserUrl('https://x.test/?openExternalBrowser=1', LINE_IOS)).toBeNull()
    })
    it('不在 LINE 裡不跳', () => {
        expect(externalBrowserUrl('https://x.test/', SAFARI)).toBeNull()
    })
})

describe('stripExternalParam', () => {
    it('到了手機瀏覽器拿掉參數，其他保留', () => {
        expect(stripExternalParam('https://x.test/orders?openExternalBrowser=1&b=2', SAFARI)).toBe('https://x.test/orders?b=2')
        expect(stripExternalParam('https://x.test/orders', SAFARI)).toBeNull()
    })
    it('還在 LINE 裡不拿掉（要靠它判斷不再跳）', () => {
        expect(stripExternalParam('https://x.test/?openExternalBrowser=1', LINE_IOS)).toBeNull()
    })
})

describe('LINE_REDIRECT_SCRIPT', () => {
    // 在假的 navigator / location 裡跑字串版，結果要跟 externalBrowserUrl 一致
    const run = (href: string, ua: string) => {
        let replaced: string | null = null
        const location = { href, replace: (u: string) => (replaced = u) }
        new Function('navigator', 'location', 'URL', LINE_REDIRECT_SCRIPT)({ userAgent: ua }, location, URL)
        return replaced
    }
    it('跟 externalBrowserUrl 的規則一致', () => {
        for (const [href, ua] of [
            ['https://x.test/box/IMPH?a=1', LINE_IOS],
            ['https://x.test/?openExternalBrowser=1', LINE_ANDROID],
            ['https://x.test/', SAFARI],
            ['https://x.test/', OTHER],
        ]) {
            expect(run(href, ua)).toBe(externalBrowserUrl(href, ua))
        }
    })
})
