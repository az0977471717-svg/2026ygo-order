import { describe, expect, it } from 'vitest'
import { LOCK_ARCHIVED_MESSAGE, LOCK_BEFORE_CLOSE_MESSAGE, LOCK_DRAFT_MESSAGE, isEarlyLock, priceLockDenial, priceUnlockDenial } from './price-lock-rules'

const closeAt = new Date('2026-11-20T12:00:00Z')
const before = new Date('2026-11-20T11:59:59Z')
const after = new Date('2026-11-20T12:00:01Z')

describe('priceLockDenial', () => {
    it('截單前（含剛好截單時間）不能定版', () => {
        expect(priceLockDenial({ closeAt, allocatedAt: null }, before)).toBe(LOCK_BEFORE_CLOSE_MESSAGE)
        expect(priceLockDenial({ closeAt, allocatedAt: null }, closeAt)).toBe(LOCK_BEFORE_CLOSE_MESSAGE)
    })

    it('截單後可以定版（不論有沒有公布配卡）', () => {
        expect(priceLockDenial({ closeAt, allocatedAt: null }, after)).toBeNull()
        expect(priceLockDenial({ closeAt, allocatedAt: after }, after)).toBeNull()
    })

    it('接受字串時間（前台從 API 拿到的格式）', () => {
        expect(priceLockDenial({ closeAt: closeAt.toISOString(), allocatedAt: null }, before)).toBe(LOCK_BEFORE_CLOSE_MESSAGE)
    })
})

describe('isEarlyLock', () => {
    it('截單後、還沒公布配卡才算提早定版', () => {
        expect(isEarlyLock({ closeAt, allocatedAt: null }, after)).toBe(true)
        expect(isEarlyLock({ closeAt, allocatedAt: after }, after)).toBe(false)
    })

    it('截單前本來就不能定版，不算提早定版', () => {
        expect(isEarlyLock({ closeAt, allocatedAt: null }, before)).toBe(false)
    })
})

describe('定版的卡盒狀態限制', () => {
    it('準備中不能定版（沒有截單時間也一樣）', () => {
        expect(priceLockDenial({ closeAt: null, allocatedAt: null, status: 'DRAFT' }, after)).toBe(LOCK_DRAFT_MESSAGE)
    })
    it('已封存不能定版、也不能解除定版', () => {
        expect(priceLockDenial({ closeAt, allocatedAt: closeAt, status: 'ARCHIVED' }, after)).toBe(LOCK_ARCHIVED_MESSAGE)
        expect(priceUnlockDenial({ status: 'ARCHIVED' })).toBe(LOCK_ARCHIVED_MESSAGE)
    })
    it('配卡中可以定版與解除定版', () => {
        expect(priceLockDenial({ closeAt, allocatedAt: closeAt, status: 'ALLOCATING' }, after)).toBeNull()
        expect(priceUnlockDenial({ status: 'ALLOCATING' })).toBeNull()
    })
})
