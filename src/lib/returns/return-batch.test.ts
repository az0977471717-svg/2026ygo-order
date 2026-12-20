import { describe, expect, it } from 'vitest'
import { chunkIds, partialReturnMessage, runReturnChunks } from './return-batch'

const one = (n: number) => ({ count: n, promoted: n, leftover: 0, overfilled: 0 })

describe('退卡分批', () => {
    it('依順序切批', () => {
        expect(chunkIds([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]])
        expect(chunkIds([], 2)).toEqual([])
    })
    it('全部完成時合計每批結果', async () => {
        const seen: number[][] = []
        const r = await runReturnChunks([1, 2, 3, 4, 5], async (p) => (seen.push(p), one(p.length)), 2)
        expect(seen).toEqual([[1, 2], [3, 4], [5]])
        expect(r).toEqual({ tally: one(5), error: null })
    })
    it('中途失敗：停下並回傳已完成的張數', async () => {
        const boom = new Error('逾時')
        let calls = 0
        const r = await runReturnChunks([1, 2, 3, 4, 5], async (p) => {
            if (++calls === 2) throw boom
            return one(p.length)
        }, 2)
        expect(calls).toBe(2)
        expect(r.tally.count).toBe(2)
        expect(r.error).toBe(boom)
    })
    it('部分完成訊息', () => {
        expect(partialReturnMessage('核准', 40, 100, '逾時')).toBe('已核准 40 張，其餘 60 張沒有處理（逾時），請重新整理後再處理剩下的')
    })
})
