import { describe, expect, it } from 'vitest'
import { busyActive, busyMessage, deviceLabel, lastSeenText, LEASE_MS } from './box-busy-rules'

describe('長時間操作（其他裝置暫時不能改）', () => {
    const now = new Date('2026-12-10T06:05:00Z')
    it('過了期限就當沒有', () => {
        expect(busyActive(null, now)).toBe(false)
        expect(busyActive('2026-12-10T06:05:01Z', now)).toBe(true)
        expect(busyActive('2026-12-10T06:05:00Z', now)).toBe(false)
    })
    it('最後一次回報 = 期限 − LEASE_MS', () => {
        expect(lastSeenText(new Date(now.getTime() + LEASE_MS - 10_000).toISOString(), now)).toBe('10 秒前還在做')
        expect(lastSeenText(new Date(now.getTime() + LEASE_MS).toISOString(), now)).toBe('剛剛還在做')
    })
    it('擋下時說清楚誰、哪台、做到哪，不提「鎖」', () => {
        const msg = busyMessage({ task: 'FILL_IMAGES', userName: '阿丹', device: 'iPhone', startedAt: '2026-12-10T06:01:00Z', progress: '32 / 95' })
        expect(msg).toContain('正在補參考卡圖')
        expect(msg).toContain('阿丹 的iPhone')
        expect(msg).toContain('已做 32 / 95')
        expect(msg).not.toContain('鎖')
    })
    it('裝置名稱', () => {
        expect(deviceLabel('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0) Line/14.0')).toBe('iPhone（LINE 內）')
        expect(deviceLabel('Mozilla/5.0 (Windows NT 10.0; Win64; x64)')).toBe('Windows 電腦')
        expect(deviceLabel(null)).toBeNull()
    })
})
