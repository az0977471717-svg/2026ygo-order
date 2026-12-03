import { describe, expect, it } from 'vitest'
import { guessOfficialUrl, parseOfficialUrl } from './official-url'

describe('parseOfficialUrl', () => {
    it('空白、沒傳 = 不設定', () => {
        expect(parseOfficialUrl('  ')).toEqual({ ok: true, url: null })
        expect(parseOfficialUrl(undefined)).toEqual({ ok: true, url: null })
    })
    it('官方網站的網址（去掉前後空白）', () => {
        expect(parseOfficialUrl(' https://www.yugioh-card.com/japan/products/paso/ ')).toEqual({
            ok: true,
            url: 'https://www.yugioh-card.com/japan/products/paso/',
        })
        expect(parseOfficialUrl('https://yugioh-card.com/japan/products/27pp/').ok).toBe(true)
    })
    it('其他網站、http、像官網的假網域、帶帳密都不接受', () => {
        for (const bad of [
            'https://yugioh-wiki.net/?PASO',
            'http://www.yugioh-card.com/japan/products/paso/',
            'https://www.yugioh-card.com.evil.example/',
            'https://evil.example/?u=https://www.yugioh-card.com/',
            'https://user:pw@www.yugioh-card.com/japan/',
            'javascript:alert(1)',
            '官方網站',
        ]) {
            expect(parseOfficialUrl(bad).ok, bad).toBe(false)
        }
    })
    it('太長不接受', () => {
        expect(parseOfficialUrl(`https://www.yugioh-card.com/${'a'.repeat(300)}`).ok).toBe(false)
    })
})

describe('guessOfficialUrl', () => {
    it('代號轉小寫接在官方商品一覽後面', () => {
        expect(guessOfficialUrl('RV02')).toBe('https://www.yugioh-card.com/japan/products/rv02/')
        expect(guessOfficialUrl('27PP')).toBe('https://www.yugioh-card.com/japan/products/27pp/')
    })
    it('有符號或空白的代號不猜', () => {
        expect(guessOfficialUrl('RV-02')).toBeNull()
        expect(guessOfficialUrl('')).toBeNull()
    })
})
