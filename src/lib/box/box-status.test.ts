import { describe, expect, it } from 'vitest'
import { canPlayerCancelTicket, getBoxPhase, getBoxStatusBadge, isAddonTicket, isBoxOrderable, isNotYetOpen, isPreorderOpen, MAX_OPEN_WAIT_MS, msUntilNextOpen } from './box-status'

const openAt = '2026-11-01T12:00:00+08:00'
const closeAt = '2026-11-10T20:00:00+08:00'
const before = new Date('2026-10-31T12:00:00+08:00')
const during = new Date('2026-11-05T12:00:00+08:00')
const after = new Date('2026-11-11T12:00:00+08:00')

const box = (over: Record<string, unknown> = {}) => ({ status: 'OPEN', openAt, closeAt, allocatedAt: null, leftoverClosedAt: null, ...over })

describe('getBoxPhase', () => {
    it('公開的卡盒依時間分成尚未開放、預購、加購', () => {
        expect(getBoxPhase(box(), before)).toBe('NOT_YET')
        expect(getBoxPhase(box(), during)).toBe('OPEN')
        expect(getBoxPhase(box(), after)).toBe('ADDON')
    })

    it('剛好在截止時間還算預購中', () => {
        expect(getBoxPhase(box(), new Date(closeAt))).toBe('OPEN')
    })

    it('公布配卡後是剩卡加購', () => {
        expect(getBoxPhase(box({ status: 'ALLOCATING', allocatedAt: after }), after)).toBe('LEFTOVER')
    })

    it('準備中、封存的卡盒不能下單，不受時間影響', () => {
        for (const status of ['DRAFT', 'ARCHIVED', 'SETTLED']) {
            expect(getBoxPhase(box({ status }), during)).toBe('OTHER')
        }
        // 配卡中但還沒公布（allocatedAt 為 null）也不能下單
        expect(getBoxPhase(box({ status: 'ALLOCATING' }), after)).toBe('OTHER')
    })
})

describe('可否下單', () => {
    it('預購、加購、剩卡期間可以下單；只有截單前算預購', () => {
        expect(isBoxOrderable(box(), during)).toBe(true)
        expect(isBoxOrderable(box(), after)).toBe(true)
        expect(isBoxOrderable(box({ status: 'ALLOCATING', allocatedAt: after }), after)).toBe(true)
        expect(isBoxOrderable(box(), before)).toBe(false)
        expect(isBoxOrderable(box({ status: 'DRAFT' }), during)).toBe(false)

        expect(isPreorderOpen(box(), during)).toBe(true)
        expect(isPreorderOpen(box(), after)).toBe(false)
    })
})

describe('玩家自行取消', () => {
    const preorderTicket = { createdAt: during }
    const addonTicket = { createdAt: after }

    it('截單後才送出的明細是加購', () => {
        expect(isAddonTicket(preorderTicket, box())).toBe(false)
        expect(isAddonTicket(addonTicket, box())).toBe(true)
    })

    it('預購期間全部可以取消', () => {
        expect(canPlayerCancelTicket(preorderTicket, box(), during)).toBe(true)
    })

    it('加購期間只能取消加購的明細，預購的要申請退卡', () => {
        expect(canPlayerCancelTicket(addonTicket, box(), after)).toBe(true)
        expect(canPlayerCancelTicket(preorderTicket, box(), after)).toBe(false)
    })

    it('公布配卡後都不能自行取消', () => {
        const allocated = box({ status: 'ALLOCATING', allocatedAt: after })
        expect(canPlayerCancelTicket(addonTicket, allocated, after)).toBe(false)
    })
})

describe('getBoxStatusBadge', () => {
    it('依階段顯示標籤', () => {
        expect(getBoxStatusBadge(box(), during).label).toBe('預購中')
        expect(getBoxStatusBadge(box(), after).label).toBe('加購中')
        expect(getBoxStatusBadge(box(), before).label).toBe('尚未開放')
        expect(getBoxStatusBadge(box({ status: 'DRAFT' }), during).label).toBe('準備中')
        expect(getBoxStatusBadge(box({ status: 'ARCHIVED' }), during).label).toBe('已結團')
    })

    it('剩卡加購依群內是否停售顯示', () => {
        const allocated = box({ status: 'ALLOCATING', allocatedAt: after })
        expect(getBoxStatusBadge(allocated, after).label).toBe('剩卡加購')
        expect(getBoxStatusBadge({ ...allocated, leftoverClosedAt: after }, after).label).toBe('剩卡停售')
    })
})

describe('尚未開放的卡盒', () => {
    it('只有公開且還沒到開放時間的算尚未開放', () => {
        expect(isNotYetOpen(box(), before)).toBe(true)
        expect(isNotYetOpen(box(), new Date(openAt))).toBe(false)
        expect(isNotYetOpen(box({ status: 'DRAFT' }), before)).toBe(false)
    })

    it('距離最近一個開放時間；都已開放回傳 null', () => {
        const soon = box({ openAt: '2026-10-31T12:10:00+08:00' })
        expect(msUntilNextOpen([box(), soon], before)).toBe(10 * 60 * 1000)
        expect(msUntilNextOpen([box()], during)).toBeNull()
        expect(msUntilNextOpen([], before)).toBeNull()
    })

    it('太遠的開放時間最多等 24 小時再重算', () => {
        expect(msUntilNextOpen([box()], new Date('2026-10-01T12:00:00+08:00'))).toBe(MAX_OPEN_WAIT_MS)
    })
})
