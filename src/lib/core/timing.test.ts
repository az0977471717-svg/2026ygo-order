import { describe, expect, it } from 'vitest'
import { shouldRefreshOnReturn } from './timing'

describe('shouldRefreshOnReturn', () => {
    it('沒離開過不重抓', () => expect(shouldRefreshOnReturn(null, 100_000, 30_000)).toBe(false))
    it('離開不到門檻不重抓', () => expect(shouldRefreshOnReturn(80_000, 100_000, 30_000)).toBe(false))
    it('離開超過門檻才重抓', () => expect(shouldRefreshOnReturn(70_000, 100_000, 30_000)).toBe(true))
})
