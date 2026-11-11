import { describe, expect, it } from 'vitest'
import { formatReturnDeadline, isReturnClosed, returnDeadline } from './return-deadline'

describe('退卡申請期限（定版當天台灣時間 23:59）', () => {
    it('還沒定版：沒有期限', () => {
        expect(returnDeadline(null)).toBeNull()
        expect(isReturnClosed({ pricesLockedAt: null }, new Date('2030-01-01T00:00:00+08:00'))).toBe(false)
    })

    it('週一下午定版：截止在週二 00:00（台灣時間）', () => {
        const d = returnDeadline('2026-11-02T15:30:00+08:00')
        expect(d?.toISOString()).toBe(new Date('2026-11-03T00:00:00+08:00').toISOString())
        expect(formatReturnDeadline(d!)).toBe('11/2（一）23:59')
    })

    it('台灣時間凌晨定版（UTC 還是前一天）：仍以台灣的日期為準', () => {
        const d = returnDeadline('2026-11-02T01:00:00+08:00') // UTC 11/1 17:00
        expect(d?.toISOString()).toBe(new Date('2026-11-03T00:00:00+08:00').toISOString())
    })

    it('當天 23:59 前可以申請，00:00 起不行', () => {
        const box = { pricesLockedAt: '2026-11-02T15:30:00+08:00' }
        expect(isReturnClosed(box, new Date('2026-11-02T23:59:59+08:00'))).toBe(false)
        expect(isReturnClosed(box, new Date('2026-11-03T00:00:00+08:00'))).toBe(true)
    })

    it('跨月份顯示正確', () => {
        expect(formatReturnDeadline(returnDeadline('2026-11-30T20:00:00+08:00')!)).toBe('11/30（一）23:59')
    })
})
