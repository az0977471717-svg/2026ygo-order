import { describe, expect, it } from 'vitest'
import { DARK_CLASS, isPlayerPath, PLAYER_THEME_SCRIPT, THEME_CLASS } from './player-theme'

describe('isPlayerPath', () => {
    it('後台以外都是群友端', () => {
        expect(isPlayerPath('/')).toBe(true)
        expect(isPlayerPath('/orders/IMPH')).toBe(true)
        expect(isPlayerPath('/help')).toBe(true)
        expect(isPlayerPath('/administrator')).toBe(true)
        expect(isPlayerPath('/admin')).toBe(false)
        expect(isPlayerPath('/admin/finance')).toBe(false)
    })
})

describe('PLAYER_THEME_SCRIPT', () => {
    // 在假的 location / document / localStorage 裡跑字串版
    const run = (pathname: string, dark: boolean) => {
        const classes = new Set<string>()
        const document = { documentElement: { classList: { add: (c: string) => classes.add(c) } } }
        const localStorage = { getItem: () => (dark ? '1' : null) }
        new Function('location', 'document', 'localStorage', PLAYER_THEME_SCRIPT)({ pathname }, document, localStorage)
        return [...classes].sort()
    }
    it('跟 isPlayerPath 一致，深色依個人設定', () => {
        expect(run('/', false)).toEqual([THEME_CLASS])
        expect(run('/orders', true)).toEqual([DARK_CLASS, THEME_CLASS].sort())
        expect(run('/admin/finance', true)).toEqual([])
        for (const p of ['/', '/box/IMPH', '/admin', '/admin/logs', '/administrator']) {
            expect(run(p, false).length > 0).toBe(isPlayerPath(p))
        }
    })
})
