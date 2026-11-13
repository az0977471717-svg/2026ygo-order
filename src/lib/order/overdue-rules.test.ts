import { describe, expect, it } from 'vitest'
import { daysSince, earliestPayable, payableSince, staleCutoff, STALE_DAYS } from './overdue-rules'

const locked = '2026-11-02T15:00:00+08:00'

describe('daysSince', () => {
    it('滿 24 小時算一天', () => {
        expect(daysSince(locked, new Date('2026-11-09T14:59:00+08:00'))).toBe(6)
        expect(daysSince(locked, new Date('2026-11-09T15:00:00+08:00'))).toBe(7)
    })

    it('未來的時間算 0 天', () => {
        expect(daysSince(locked, new Date('2026-11-01T00:00:00+08:00'))).toBe(0)
    })
})

describe('payableSince / earliestPayable：從什麼時候起可以結帳', () => {
    it('定版前就配到的卡：從定版起算', () => {
        expect(payableSince(locked, '2026-10-30T12:00:00+08:00')).toEqual(new Date(locked))
    })

    it('定版後才遞補到的卡：從遞補的時候起算', () => {
        expect(payableSince(locked, '2026-11-08T09:00:00+08:00')).toEqual(new Date('2026-11-08T09:00:00+08:00'))
    })

    it('定版後才買的剩卡：從買的時候起算', () => {
        expect(payableSince(locked, '2026-11-05T12:00:00+08:00')).toEqual(new Date('2026-11-05T12:00:00+08:00'))
    })

    it('取最早的；沒有待結帳的卡回傳 null', () => {
        expect(earliestPayable(locked, ['2026-11-06T12:00:00+08:00', '2026-11-04T12:00:00+08:00'])).toEqual(
            new Date('2026-11-04T12:00:00+08:00')
        )
        expect(earliestPayable(locked, [])).toBeNull()
    })
})

describe('staleCutoff：資料庫篩選用的分界時間', () => {
    it('分界時間之前（含）開始的剛好是超過 STALE_DAYS 天的', () => {
        const now = new Date('2026-11-13T12:00:00+08:00')
        const cutoff = staleCutoff(now)
        expect(daysSince(cutoff, now)).toBe(STALE_DAYS)
        expect(daysSince(new Date(cutoff.getTime() - 1), now)).toBeGreaterThanOrEqual(STALE_DAYS)
        expect(daysSince(new Date(cutoff.getTime() + 1), now)).toBe(STALE_DAYS - 1)
    })
})
