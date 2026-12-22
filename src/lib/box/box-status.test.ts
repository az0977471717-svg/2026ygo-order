import { describe, expect, it } from 'vitest'
import { canPlayerCancelTicket, getBoxPhase, getPlayerAccess, getBoxStatusBadge, isAddonTicket, isBoxOrderable, isNotYetOpen, isPreorderOpen, MAX_PHASE_WAIT_MS, msUntilNextPhaseChange } from './box-status'

const openAt = '2026-11-01T12:00:00+08:00'
const closeAt = '2026-11-10T20:00:00+08:00'
const before = new Date('2026-10-31T12:00:00+08:00')
const during = new Date('2026-11-05T12:00:00+08:00')
const after = new Date('2026-11-11T12:00:00+08:00')

const box = (over: Record<string, unknown> = {}) => ({ status: 'OPEN', openAt, closeAt, allocatedAt: null, leftoverClosedAt: null, ...over })

describe('getBoxPhase', () => {
    it('公開的卡盒依時間分成尚未開放、預購、已截單（配卡中）', () => {
        expect(getBoxPhase(box(), before)).toBe('NOT_YET')
        expect(getBoxPhase(box(), during)).toBe('OPEN')
        expect(getBoxPhase(box(), after)).toBe('CLOSED')
    })

    it('剛好在截止時間還算預購中', () => {
        expect(getBoxPhase(box(), new Date(closeAt))).toBe('OPEN')
    })

    it('公布配卡後是現貨加購', () => {
        expect(getBoxPhase(box({ status: 'ALLOCATING', allocatedAt: after }), after)).toBe('LEFTOVER')
    })

    it('準備中、封存的卡盒不能下單，不受時間影響；配卡中尚未公布視為已截單（CLOSED）', () => {
        for (const status of ['DRAFT', 'ARCHIVED', 'SETTLED']) {
            expect(getBoxPhase(box({ status }), during)).toBe('OTHER')
        }
        // 配卡中但還沒公布（allocatedAt 為 null）：同樣屬於已截單、店長配卡中
        expect(getBoxPhase(box({ status: 'ALLOCATING' }), after)).toBe('CLOSED')
    })
})

describe('可否下單', () => {
    it('預購、現貨期間可以下單；截單到公布配卡之間不能下單', () => {
        expect(isBoxOrderable(box(), during)).toBe(true)
        expect(isBoxOrderable(box(), after)).toBe(false)
        // 預購自己的剩卡群友不能買（改由群內現貨賣），只剩管理員代加
        expect(isBoxOrderable(box({ status: 'ALLOCATING', allocatedAt: after }), after)).toBe(false)
        expect(isBoxOrderable(box({ status: 'ALLOCATING', allocatedAt: after }), after, { byAdmin: true })).toBe(true)
        expect(isBoxOrderable(box({ status: 'ALLOCATING', allocatedAt: after, leftoverClosedAt: after }), after)).toBe(false)
        expect(isBoxOrderable(box({ status: 'ALLOCATING', allocatedAt: after, leftoverClosedAt: after }), after, { byAdmin: true })).toBe(true)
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

    it('截單後（店長配卡中）都不能自行取消', () => {
        expect(canPlayerCancelTicket(addonTicket, box(), after)).toBe(false)
        expect(canPlayerCancelTicket(preorderTicket, box(), after)).toBe(false)
    })

    it('公布配卡後都不能自行取消', () => {
        const allocated = box({ status: 'ALLOCATING', allocatedAt: after })
        expect(canPlayerCancelTicket(addonTicket, allocated, after)).toBe(false)
    })
})

describe('getBoxStatusBadge', () => {
    it('配卡中：後台紫色、群友那邊維持灰色', () => {
        const allocating = box({ status: 'ALLOCATING' })
        expect(getBoxStatusBadge(allocating, after, { forAdmin: true }).className).toContain('violet')
        expect(getBoxStatusBadge(allocating, after).className).toContain('gray')
        expect(getBoxStatusBadge(allocating, after).label).toBe('配卡中')
    })
    it('依階段顯示標籤', () => {
        expect(getBoxStatusBadge(box(), during).label).toBe('預購中')
        expect(getBoxStatusBadge(box(), after).label).toBe('配卡中')
        expect(getBoxStatusBadge(box(), after, { forAdmin: true }).className).toContain('violet')
        expect(getBoxStatusBadge(box(), before).label).toBe('尚未開放')
        expect(getBoxStatusBadge(box({ status: 'DRAFT' }), during).label).toBe('準備中')
        expect(getBoxStatusBadge(box({ status: 'ARCHIVED' }), during).label).toBe('已結束')
    })

    it('預購公布配卡後是已配卡；群友端開放中的群內現貨是現貨', () => {
        const allocated = box({ status: 'ALLOCATING', allocatedAt: after })
        expect(getBoxStatusBadge(allocated, after).label).toBe('已配卡')
        expect(getBoxStatusBadge({ ...allocated, shopOpenAt: after }, after).label).toBe('現貨')
    })
})

describe('尚未開放的卡盒', () => {
    it('只有公開且還沒到開放時間的算尚未開放', () => {
        expect(isNotYetOpen(box(), before)).toBe(true)
        expect(isNotYetOpen(box(), new Date(openAt))).toBe(false)
        expect(isNotYetOpen(box({ status: 'DRAFT' }), before)).toBe(false)
    })

})

describe('msUntilNextPhaseChange', () => {
    it('尚未開放的卡盒等到開放時間', () => {
        const soon = box({ openAt: '2026-10-31T12:10:00+08:00' })
        expect(msUntilNextPhaseChange([box(), soon], before)).toBe(10 * 60 * 1000)
    })

    it('預購中的卡盒等到截單時間過後（剛好在截單時間還算預購中）', () => {
        const at = new Date('2026-11-10T19:30:00+08:00')
        expect(msUntilNextPhaseChange([box()], at)).toBe(30 * 60 * 1000 + 1)
        // 尚未開放與預購中混在一起時取最近的
        const later = box({ openAt: '2026-11-10T21:00:00+08:00', closeAt: '2026-11-20T20:00:00+08:00' })
        expect(msUntilNextPhaseChange([later, box()], at)).toBe(30 * 60 * 1000 + 1)
    })

    it('截單後、配卡、準備中等不會依時間換階段，回傳 null', () => {
        expect(msUntilNextPhaseChange([box()], after)).toBeNull()
        expect(msUntilNextPhaseChange([box({ status: 'ALLOCATING', allocatedAt: after })], during)).toBeNull()
        expect(msUntilNextPhaseChange([box({ status: 'DRAFT' })], before)).toBeNull()
        expect(msUntilNextPhaseChange([], before)).toBeNull()
    })

    it('太遠的時間最多等 24 小時再重算', () => {
        expect(msUntilNextPhaseChange([box()], new Date('2026-10-01T12:00:00+08:00'))).toBe(MAX_PHASE_WAIT_MS)
        expect(msUntilNextPhaseChange([box()], during)).toBe(MAX_PHASE_WAIT_MS)
    })
})

describe('getPlayerAccess', () => {
    const access = (over: Record<string, unknown>, now: Date) => {
        const a = getPlayerAccess(box(over), now)
        return [a.visible, a.orderable]
    }

    it('準備中、尚未開放：群友看不到', () => {
        expect(access({ status: 'DRAFT' }, during)).toEqual([false, false])
        expect(access({}, before)).toEqual([false, false])
        expect(getPlayerAccess(box(), before).text).toContain('自動開放')
    })

    it('預購期間能下單；截單後看得到但不能下單', () => {
        expect(access({}, during)).toEqual([true, true])
        expect(access({}, after)).toEqual([true, false])
    })

    it('配卡中（未公布）：看得到但不能下單', () => {
        expect(access({ status: 'ALLOCATING' }, after)).toEqual([true, false])
    })

    it('公布配卡後大廳不顯示預購（現貨改由群內現貨賣）', () => {
        expect(access({ status: 'ALLOCATING', allocatedAt: after }, after)).toEqual([false, false])
        expect(access({ status: 'ALLOCATING', allocatedAt: after, leftoverClosedAt: after }, after)).toEqual([false, false])
    })

    it('已結團：看不到', () => {
        expect(access({ status: 'ARCHIVED' }, after)).toEqual([false, false])
    })

    it('能下單的判斷跟下單 API 一致', () => {
        for (const over of [
            {},
            { status: 'DRAFT' },
            { status: 'ALLOCATING' },
            { status: 'ALLOCATING', allocatedAt: after },
            { status: 'ALLOCATING', allocatedAt: after, leftoverClosedAt: after },
            { status: 'ARCHIVED' },
        ]) {
            for (const now of [before, during, after]) {
                expect(getPlayerAccess(box(over), now).orderable).toBe(isBoxOrderable(box(over), now))
            }
        }
    })
})

describe('群友端的群內現貨（帶 shopOpenAt）', () => {
    const allocated = { status: 'ALLOCATING', openAt, closeAt, allocatedAt: after, leftoverClosedAt: null }
    const shopOnly = (shopOpenAt: Date | null) => ({ status: 'SHOP', openAt: shopOpenAt, closeAt: shopOpenAt, allocatedAt: null, leftoverClosedAt: null, shopOpenAt })
    const later = new Date(after.getTime() + 3_600_000)
    it('預購還在進行時照預購的階段，不看群內現貨', () => {
        expect(getBoxPhase({ ...box(), shopOpenAt: before }, during)).toBe('OPEN')
        expect(getBoxPhase({ ...box({ status: 'ALLOCATING' }), shopOpenAt: before }, after)).toBe('CLOSED')
    })
    it('公布配卡後：群內現貨公布了是現貨、還沒公布或沒開是其他（大廳不顯示）', () => {
        expect(getBoxPhase({ ...allocated, shopOpenAt: after }, after)).toBe('LEFTOVER')
        expect(getBoxPhase({ ...allocated, shopOpenAt: later }, after)).toBe('OTHER')
        expect(getBoxPhase({ ...allocated, shopOpenAt: null }, after)).toBe('OTHER')
        expect(getBoxPhase({ ...allocated, status: 'ARCHIVED', shopOpenAt: after }, after)).toBe('LEFTOVER')
    })
    it('沒有預購：預約中是尚未開放，時間到變現貨；停止後是其他', () => {
        expect(getBoxPhase(shopOnly(later), after)).toBe('NOT_YET')
        expect(isNotYetOpen(shopOnly(later), after)).toBe(true)
        expect(getBoxPhase(shopOnly(after), after)).toBe('LEFTOVER')
        expect(getBoxPhase(shopOnly(null), after)).toBe('OTHER')
    })
    it('開放中的現貨群友可以下單', () => {
        expect(isBoxOrderable({ ...allocated, shopOpenAt: after }, after)).toBe(true)
        expect(isBoxOrderable(shopOnly(after), after)).toBe(true)
        expect(isBoxOrderable(shopOnly(later), after)).toBe(false)
    })
    it('預約公布的時間到時要重新判斷', () => {
        expect(msUntilNextPhaseChange([{ ...allocated, shopOpenAt: later }], after)).toBe(3_600_000)
        expect(msUntilNextPhaseChange([shopOnly(later)], after)).toBe(3_600_000)
        expect(msUntilNextPhaseChange([{ ...allocated, shopOpenAt: after }], after)).toBeNull()
    })
})