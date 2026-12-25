import { createHmac } from 'crypto'
import { beforeAll, describe, expect, it } from 'vitest'
import { createSessionValue, parseSessionValue, sessionVersionMatches } from './session-value'

const SECRET = 'test-secret-test-secret-test-secret-1234'
const NOW = 1_800_000_000_000
const sign = (payload: string) => createHmac('sha256', SECRET).update(payload).digest('base64url')

beforeAll(() => {
    process.env.SESSION_SECRET = SECRET
})

describe('session cookie 登入版本', () => {
    it('新格式帶登入版本，解得回 id 與版本', () => {
        const v = createSessionValue('user-1', 3, NOW)
        expect(v.split('.')).toHaveLength(4)
        expect(parseSessionValue(v, NOW)).toEqual({ userId: 'user-1', version: 3 })
    })

    it('舊格式（沒有版本）視為版本 0，上線時不會把大家登出', () => {
        const payload = `user-1.${NOW + 1000}`
        expect(parseSessionValue(`${payload}.${sign(payload)}`, NOW)).toEqual({ userId: 'user-1', version: 0 })
    })

    it('竄改版本或 id 會讓簽章失效', () => {
        const v = createSessionValue('user-1', 3, NOW)
        expect(parseSessionValue(v.replace('.v3.', '.v4.'), NOW)).toBeNull()
        expect(parseSessionValue(v.replace('user-1', 'user-2'), NOW)).toBeNull()
    })

    it('舊格式不能被改成新格式冒用別的版本', () => {
        const payload = `user-1.${NOW + 1000}`
        const legacy = `${payload}.${sign(payload)}`
        const [id, exp, sig] = legacy.split('.')
        expect(parseSessionValue(`${id}.v9.${exp}.${sig}`, NOW)).toBeNull()
    })

    it('過期、格式錯誤都回 null', () => {
        const v = createSessionValue('user-1', 0, NOW)
        expect(parseSessionValue(v, NOW + 31 * 24 * 60 * 60 * 1000)).toBeNull()
        expect(parseSessionValue('a.b', NOW)).toBeNull()
        expect(parseSessionValue('a.x1.2.3', NOW)).toBeNull()
        expect(parseSessionValue(undefined, NOW)).toBeNull()
    })

    it('強制重新登入（資料庫版本 +1）後舊 cookie 對不上', () => {
        const s = parseSessionValue(createSessionValue('user-1', 0, NOW), NOW)!
        expect(sessionVersionMatches(s, 0)).toBe(true)
        expect(sessionVersionMatches(s, 1)).toBe(false)
    })
})
