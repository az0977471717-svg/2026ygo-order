import { describe, expect, it } from 'vitest'
import { safeReturnPath } from './return-path'

describe('safeReturnPath', () => {
    it('站內路徑照常導回（含查詢與 #）', () => {
        expect(safeReturnPath('/')).toBe('/')
        expect(safeReturnPath('/box/ABC?sale=2')).toBe('/box/ABC?sale=2')
        expect(safeReturnPath('/orders#top')).toBe('/orders#top')
    })

    it('外部網址與協定相對網址不收', () => {
        expect(safeReturnPath('https://evil.com')).toBeNull()
        expect(safeReturnPath('//evil.com')).toBeNull()
        expect(safeReturnPath('evil.com')).toBeNull()
    })

    it('控制字元與反斜線的繞過不收', () => {
        expect(safeReturnPath('/\t/evil.com')).toBeNull()
        expect(safeReturnPath('/\n/evil.com')).toBeNull()
        expect(safeReturnPath('/\r/evil.com')).toBeNull()
        expect(safeReturnPath('/\\evil.com')).toBeNull()
        expect(safeReturnPath('/\x00/evil.com')).toBeNull()
        expect(safeReturnPath(new URLSearchParams('next=/%09/evil.com').get('next'))).toBeNull()
    })

    it('API、登入與維護頁不收（以解析後路徑判斷）', () => {
        expect(safeReturnPath('/api/auth/logout')).toBeNull()
        expect(safeReturnPath('/api')).toBeNull()
        expect(safeReturnPath('/x/../api/auth/logout')).toBeNull()
        expect(safeReturnPath('/test-login')).toBeNull()
        expect(safeReturnPath('/maintenance')).toBeNull()
    })

    it('空值不收', () => {
        expect(safeReturnPath(null)).toBeNull()
        expect(safeReturnPath(undefined)).toBeNull()
        expect(safeReturnPath('')).toBeNull()
    })
})
