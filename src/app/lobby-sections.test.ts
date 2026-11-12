import { describe, expect, it } from 'vitest'
import { closingSoonText, groupLobbyBoxes, msUntilLobbyRefresh } from './lobby-sections'

const now = new Date('2026-11-12T12:00:00Z')
const past = '2026-11-01T00:00:00Z'
const box = (code: string, over: Record<string, unknown> = {}) => ({
    code,
    status: 'OPEN',
    openAt: past,
    closeAt: '2026-11-20T00:00:00Z',
    allocatedAt: null as string | null,
    ...over,
})

describe('groupLobbyBoxes', () => {
    it('依階段分區，順序為預購、截單後加購、剩卡加購、配卡中', () => {
        const sections = groupLobbyBoxes(
            [
                box('LEFT', { status: 'ALLOCATING', allocatedAt: past }),
                box('PAUSE', { status: 'ALLOCATING' }),
                box('ADD', { closeAt: '2026-11-10T00:00:00Z' }),
                box('OPEN'),
            ],
            now
        )
        expect(sections.map((s) => [s.key, s.boxes.map((b) => b.code)])).toEqual([
            ['OPEN', ['OPEN']],
            ['ADDON', ['ADD']],
            ['LEFTOVER', ['LEFT']],
            ['PAUSED', ['PAUSE']],
        ])
    })

    it('配卡中以外不能下單的狀態不放進任何區塊', () => {
        expect(groupLobbyBoxes([box('S', { status: 'SETTLED' }), box('D', { status: 'DRAFT' })], now)).toEqual([])
    })

    it('沒有卡盒的區塊不回傳', () => {
        expect(groupLobbyBoxes([box('OPEN')], now).map((s) => s.key)).toEqual(['OPEN'])
        expect(groupLobbyBoxes([], now)).toEqual([])
    })

    it('預購中依截單時間近的排前面，其他區塊維持原順序', () => {
        const sections = groupLobbyBoxes(
            [
                box('LATE', { closeAt: '2026-11-30T00:00:00Z' }),
                box('SOON', { closeAt: '2026-11-13T00:00:00Z' }),
                box('L1', { status: 'ALLOCATING', allocatedAt: past }),
                box('L2', { status: 'ALLOCATING', allocatedAt: past }),
            ],
            now
        )
        expect(sections[0].boxes.map((b) => b.code)).toEqual(['SOON', 'LATE'])
        expect(sections[1].boxes.map((b) => b.code)).toEqual(['L1', 'L2'])
    })
})

describe('closingSoonText', () => {
    const closing = (closeAt: string) => box('X', { closeAt })

    it('離截單超過 2 小時不提醒', () => {
        expect(closingSoonText(closing('2026-11-12T14:00:01Z'), now)).toBeNull()
    })

    it('2 小時內顯示剩餘時間，分鐘無條件進位', () => {
        expect(closingSoonText(closing('2026-11-12T14:00:00Z'), now)).toBe('剩 2 小時截單')
        expect(closingSoonText(closing('2026-11-12T13:20:00Z'), now)).toBe('剩 1 小時 20 分截單')
        expect(closingSoonText(closing('2026-11-12T12:45:00Z'), now)).toBe('剩 45 分鐘截單')
        expect(closingSoonText(closing('2026-11-12T12:00:30Z'), now)).toBe('剩 1 分鐘截單')
        expect(closingSoonText(closing('2026-11-12T12:00:00Z'), now)).toBe('剩 1 分鐘截單')
    })

    it('截單後、配卡中不提醒', () => {
        expect(closingSoonText(closing('2026-11-12T11:59:00Z'), now)).toBeNull()
        expect(closingSoonText(box('X', { status: 'ALLOCATING', closeAt: '2026-11-12T13:00:00Z' }), now)).toBeNull()
    })
})

describe('msUntilLobbyRefresh', () => {
    it('離截單超過 2 小時：等到進入 2 小時提醒', () => {
        expect(msUntilLobbyRefresh([box('X', { closeAt: '2026-11-12T15:00:00Z' })], now)).toBe(60 * 60 * 1000)
    })

    it('提醒中：等到倒數分鐘數變小', () => {
        expect(msUntilLobbyRefresh([box('X', { closeAt: '2026-11-12T12:45:30Z' })], now)).toBe(30 * 1000)
        expect(msUntilLobbyRefresh([box('X', { closeAt: '2026-11-12T12:45:00Z' })], now)).toBe(60 * 1000)
    })

    it('沒有預購中或尚未開放的卡盒不用更新', () => {
        expect(msUntilLobbyRefresh([box('X', { status: 'ALLOCATING', allocatedAt: past })], now)).toBeNull()
        expect(msUntilLobbyRefresh([], now)).toBeNull()
    })
})
