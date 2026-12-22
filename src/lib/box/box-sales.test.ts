import { describe, expect, it } from 'vitest'
import {
    ITEM_GROUP_LABEL,
    boxChips,
    activeStock,
    canStartPreorder,
    categoriesOf,
    endedSales,
    exportSummary,
    groupByYear,
    inTab,
    isSelling,
    EMPTY_STOCK,
    type BoxStock,
    leftoverRutenMissing,
    matchBox,
    matchesCategory,
    pushRecent,
    sortedActive,
    type SaleSummary,
} from './box-sales'

const now = new Date('2026-12-09T12:00:00+08:00')
let nextId = 1
const sale = (over: Partial<SaleSummary> = {}): SaleSummary => ({
    id: nextId++,
    kind: 'PREORDER',
    status: 'OPEN',
    openAt: '2026-12-01T00:00:00+08:00',
    closeAt: '2026-12-20T22:00:00+08:00',
    allocatedAt: null,
    pricesLockedAt: null,
    leftoverClosedAt: null,
    createdAt: '2026-12-01T00:00:00+08:00',
    totalQty: 0,
    stockItems: 0,
    exportedItems: 0,
    exportedQty: 0,
    ...over,
})
const stock = (over: Partial<SaleSummary> = {}) => sale({ kind: 'STOCK', status: 'DRAFT', openAt: null, closeAt: null, totalQty: 3, ...over })

describe('一盒的販售', () => {
    it('只在型錄：沒在賣、可以開單卡預購', () => {
        const box = { sales: [] }
        expect(isSelling(box)).toBe(false)
        expect(canStartPreorder(box)).toBe(true)
        expect(boxChips(box, now).map((c) => c.label)).toEqual(['沒在賣'])
    })

    it('單卡預購與露天上架同時進行：都算進行中，預購排前面', () => {
        const p = sale({ status: 'ALLOCATING', allocatedAt: '2026-12-05' })
        const s1 = stock()
        const s2 = stock()
        const box = { sales: [s1, p, s2] }
        expect(sortedActive(box).map((s) => s.id)).toEqual([p.id, s2.id, s1.id])
        expect(boxChips(box, now).map((c) => c.label)).toEqual(['現貨加購', '露天上架中', '露天上架中'])
        expect(canStartPreorder(box)).toBe(false)
    })

    it('露天上架同時只能一次：開著的那次；結束後可以再開', () => {
        const s = stock()
        expect(activeStock({ sales: [s] })?.id).toBe(s.id)
        expect(activeStock({ sales: [stock({ status: 'ARCHIVED' })] })).toBeNull()
    })

    it('單卡預購結束後不能再開；結束的列入紀錄', () => {
        const p = sale({ status: 'ARCHIVED' })
        const s = stock({ status: 'ARCHIVED' })
        const box = { sales: [p, s] }
        expect(isSelling(box)).toBe(false)
        expect(canStartPreorder(box)).toBe(false)
        expect(endedSales(box).map((x) => x.id)).toEqual([s.id, p.id])
        expect(boxChips(box, now).map((c) => c.label)).toEqual(['沒在賣'])
    })

    it('單卡預購還沒公開：標「單卡預購準備中」，放在「準備中」分頁（買不到）', () => {
        const box = { sales: [sale({ status: 'DRAFT' })] }
        expect(boxChips(box, now).map((c) => c.label)).toEqual(['單卡預購準備中'])
        expect(inTab(box, 'SELLING')).toBe(false)
        expect(inTab(box, 'PREP')).toBe(true)
    })

    it('販賣中：單卡預購已公開，或露天上架中（露天上架沒有公開這一步）', () => {
        expect(inTab({ sales: [sale({ status: 'OPEN' })] }, 'SELLING')).toBe(true)
        expect(inTab({ sales: [stock()] }, 'SELLING')).toBe(true)
        expect(inTab({ sales: [sale({ status: 'DRAFT' }), stock()] }, 'SELLING')).toBe(true)
        expect(inTab({ sales: [] }, 'PREP')).toBe(true)
    })
})

describe('庫存轉露天照流程', () => {
    it('公布配卡、定版都做完才能開始；還差的照順序列出', () => {
        expect(leftoverRutenMissing(sale())).toEqual(['allocate', 'lock'])
        expect(leftoverRutenMissing(sale({ allocatedAt: '2026-12-21' }))).toEqual(['lock'])
        expect(leftoverRutenMissing(sale({ pricesLockedAt: '2026-12-21' }))).toEqual(['allocate'])
        expect(leftoverRutenMissing(sale({ allocatedAt: '2026-12-21', pricesLockedAt: '2026-12-22' }))).toEqual([])
    })
})

describe('導出狀況', () => {
    it('有導出過寫項數與張數，沒有寫沒導出過', () => {
        expect(exportSummary(stock({ exportedItems: 3, exportedQty: 5 }))).toBe('導出過 3 項・5 張')
        expect(exportSummary(stock())).toBe('沒導出過')
    })
})

describe('卡盒清單', () => {
    it('搜尋代號或名稱', () => {
        expect(matchBox({ code: 'RV02', name: 'RARITY' }, ' rv')).toBe(true)
        expect(matchBox({ code: 'RV02', name: 'RARITY' }, 'rarity')).toBe(true)
        expect(matchBox({ code: 'RV02', name: 'RARITY' }, 'imph')).toBe(false)
    })

    it('依發售年份分段，新到舊；周邊排在最後不推擠卡盒', () => {
        const groups = groupByYear([
            { code: 'A', releaseDate: '2025-03-01T00:00:00+08:00' },
            { code: 'SLEEVE-1', mode: 'ITEM', releaseDate: '2025-01-01T00:00:00+08:00' },
            { code: 'B', releaseDate: '2026-11-01T00:00:00+08:00' },
            { code: 'C', releaseDate: '2026-01-15T00:00:00+08:00' },
        ])
        expect(groups.map((g) => [g.year, g.boxes.map((b) => b.code)])).toEqual([
            ['2026', ['B', 'C']],
            ['2025', ['A']],
            [ITEM_GROUP_LABEL, ['SLEEVE-1']],
        ])
    })

    it('周邊商品不開放單卡預購', () => {
        expect(canStartPreorder({ mode: 'ITEM', sales: [] })).toBe(false)
        expect(canStartPreorder({ mode: 'CATALOG', sales: [] })).toBe(true)
    })

    it('分類只有一種時一個，且 matchesCategory 統一判斷分類篩選', () => {
        expect(categoriesOf([{ category: 'YGO' }, { category: 'YGO' }])).toEqual(['YGO'])
        expect(matchesCategory({ category: 'YGO' }, null)).toBe(true)
        expect(matchesCategory({ category: 'YGO' }, 'YGO')).toBe(true)
        expect(matchesCategory({ category: 'YGO' }, 'ACCESSORY')).toBe(false)
    })

    it('最近用過：放最前面、去重、最多 5 個', () => {
        expect(pushRecent(['A', 'B', 'C'], 'B')).toEqual(['B', 'A', 'C'])
        expect(pushRecent(['A', 'B', 'C', 'D', 'E'], 'F')).toEqual(['F', 'A', 'B', 'C', 'D'])
    })
})

describe('一份庫存：販賣中與標籤看品項上的張數', () => {
    const ended = sale({ status: 'ARCHIVED' })
    const withStock = (over: Partial<BoxStock>) => ({ sales: [ended], stock: { ...EMPTY_STOCK, ...over } })
    it('有卡在露天或手上現貨還有能賣的就算販賣中', () => {
        expect(isSelling(withStock({}))).toBe(false)
        expect(isSelling(withStock({ ruten: 2, listedItems: 1 }))).toBe(true)
        expect(isSelling(withStock({ onHand: 3, handFree: 3 }))).toBe(true)
        // 手上現貨都撥給露天又賣完了：不算
        expect(isSelling(withStock({ onHand: 2, sold: 2 }))).toBe(false)
    })
    it('在露天加「露天上架中」，只有手上現貨加「有現貨」', () => {
        expect(boxChips(withStock({ ruten: 1 }), now).map((c) => c.label)).toEqual(['露天上架中'])
        expect(boxChips(withStock({ onHand: 1, handFree: 1 }), now).map((c) => c.label)).toEqual(['有現貨'])
        expect(boxChips(withStock({}), now).map((c) => c.label)).toEqual(['沒在賣'])
    })
})

describe('群內現貨（SHOP）', () => {
    const shop = (over: Partial<SaleSummary> = {}) => sale({ kind: 'SHOP', status: 'OPEN', closeAt: null, openAt: '2026-12-01T00:00:00+08:00', ...over })
    it('開放中、預約公布算販賣中；準備中、已停止不算', () => {
        expect(isSelling({ sales: [shop()] })).toBe(true)
        expect(isSelling({ sales: [shop({ openAt: '2026-12-25T00:00:00+08:00' })] })).toBe(true)
        expect(isSelling({ sales: [shop({ status: 'DRAFT', openAt: null })] })).toBe(false)
        expect(isSelling({ sales: [shop({ leftoverClosedAt: '2026-12-05T00:00:00+08:00' })] })).toBe(false)
    })
    it('標籤寫群內現貨的狀態；排在單卡預購後面', () => {
        expect(boxChips({ sales: [shop()] }, now).map((c) => c.label)).toEqual(['群內現貨開放中'])
        expect(boxChips({ sales: [shop({ leftoverClosedAt: '2026-12-05T00:00:00+08:00' })] }, now).map((c) => c.label)).toEqual(['群內現貨已停止'])
        const s = shop()
        const p = sale()
        expect(sortedActive({ sales: [s, p] }).map((x) => x.kind)).toEqual(['PREORDER', 'SHOP'])
    })
})