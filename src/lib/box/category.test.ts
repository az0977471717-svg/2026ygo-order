import { describe, expect, it } from 'vitest'
import {
    COMMON_VARIANTS,
    ITEM_NAME_SUGGESTIONS,
    RUTEN_CATEGORY_ACCESSORY,
    RUTEN_CATEGORY_YGO,
    SINGLE_VARIANT,
    categoryLabel,
    defaultRutenCategory,
    hasRutenActivity,
    isItemDeleteLocked,
    hasWikiImport,
    isBoxMode,
    isItemMode,
    isItemSkuLocked,
    isKnownCategory,
    isSingleVariant,
    isValidModeCategory,
    nextAutoItemCode,
    normalizeItemVariants,
    summarizeRutenActivity,
    uniqueBoxCode,
    validateItemVariants,
} from './category'

describe('box category & mode rules', () => {
    it('判斷行為模式與已知分類', () => {
        expect(isBoxMode('CATALOG')).toBe(true)
        expect(isBoxMode('ITEM')).toBe(true)
        expect(isBoxMode('OTHER')).toBe(false)
        expect(isKnownCategory('YGO')).toBe(true)
        expect(isKnownCategory('ACCESSORY')).toBe(true)
        expect(isKnownCategory('UNKNOWN')).toBe(false)
    })

    it('isItemMode 與 hasWikiImport 依 mode 與 category 判斷', () => {
        expect(isItemMode({ mode: 'ITEM' })).toBe(true)
        expect(isItemMode({ mode: 'CATALOG' })).toBe(false)
        expect(isItemMode(null)).toBe(false)

        expect(hasWikiImport({ mode: 'CATALOG', category: 'YGO' })).toBe(true)
        expect(hasWikiImport({ mode: 'ITEM', category: 'YGO' })).toBe(false)
        expect(hasWikiImport({ mode: 'ITEM', category: 'ACCESSORY' })).toBe(false)
    })

    it('分類中文名稱與預設露天類別編號', () => {
        expect(categoryLabel('YGO')).toBe('遊戲王卡盒')
        expect(categoryLabel('ACCESSORY')).toBe('周邊商品')
        expect(categoryLabel('CUSTOM')).toBe('CUSTOM')

        expect(defaultRutenCategory({ mode: 'CATALOG', category: 'YGO' })).toBe(RUTEN_CATEGORY_YGO)
        expect(defaultRutenCategory({ mode: 'ITEM', category: 'ACCESSORY' })).toBe(RUTEN_CATEGORY_ACCESSORY)
        expect(defaultRutenCategory({ mode: 'ITEM', category: 'UNKNOWN' })).toBe(RUTEN_CATEGORY_ACCESSORY)
        expect(defaultRutenCategory({ mode: 'CATALOG', category: 'UNKNOWN' })).toBe(RUTEN_CATEGORY_YGO)
    })

    it('isSingleVariant 識別單一款式', () => {
        expect(isSingleVariant(SINGLE_VARIANT)).toBe(true)
        expect(isSingleVariant(` ${SINGLE_VARIANT} `)).toBe(true)
        expect(isSingleVariant('透明')).toBe(false)
    })

    it('uniqueBoxCode 重複時自動補編號', () => {
        expect(uniqueBoxCode('SLEEVE-1', ['IMPH'])).toBe('SLEEVE-1')
        expect(uniqueBoxCode('sleeve-1', ['SLEEVE-1'])).toBe('SLEEVE-1-2')
        expect(uniqueBoxCode('SLEEVE-1', ['SLEEVE-1', 'SLEEVE-1-2'])).toBe('SLEEVE-1-3')
    })

    it('nextAutoItemCode 依現有最大編號遞增並補三碼', () => {
        expect(nextAutoItemCode([])).toBe('001')
        expect(nextAutoItemCode(['001', '002'])).toBe('003')
        expect(nextAutoItemCode(['KMC-1', '005', '002'])).toBe('006')
    })

    it('isValidModeCategory 限制 CATALOG 配 YGO、ITEM 配 ACCESSORY', () => {
        expect(isValidModeCategory('CATALOG', 'YGO')).toBe(true)
        expect(isValidModeCategory('ITEM', 'ACCESSORY')).toBe(true)
        expect(isValidModeCategory('CATALOG', 'ACCESSORY')).toBe(false)
        expect(isValidModeCategory('ITEM', 'YGO')).toBe(false)
    })

    it('normalizeItemVariants：1 列可留空或取名，2 列以上每列必填、不重複且不含保留字', () => {
        expect(normalizeItemVariants([{ name: '' }])).toEqual({ rows: [{ rarity: SINGLE_VARIANT }] })
        expect(normalizeItemVariants([{ skuId: 10, name: '' }])).toEqual({ rows: [{ skuId: 10, rarity: SINGLE_VARIANT }] })
        expect(normalizeItemVariants([{ skuId: 10, name: '黑' }])).toEqual({ rows: [{ skuId: 10, rarity: '黑' }] })
        expect(normalizeItemVariants([{ skuId: 10, name: SINGLE_VARIANT }])).toEqual({ rows: [{ skuId: 10, rarity: SINGLE_VARIANT }] })
        expect(normalizeItemVariants([{ skuId: 10, name: '黑' }, { name: '白' }])).toEqual({
            rows: [
                { skuId: 10, rarity: '黑' },
                { rarity: '白' },
            ],
        })

        expect('error' in normalizeItemVariants([])).toBe(true)
        expect('error' in normalizeItemVariants([{ name: '黑' }, { name: '' }])).toBe(true)
        expect('error' in normalizeItemVariants([{ name: '黑' }, { name: ' 黑 ' }])).toBe(true)
        expect('error' in normalizeItemVariants([{ name: '黑' }, { name: SINGLE_VARIANT }])).toBe(true)
        expect(validateItemVariants(['黑'])).toBe('')
        expect(validateItemVariants([SINGLE_VARIANT])).toBe('')
    })

    it('isItemDeleteLocked 只擋進行中上架已導出的商品；只填數量可刪', () => {
        expect(isItemDeleteLocked([{ pulledQty: 3, rutenExportedAt: null, sale: { status: 'DRAFT' } }])).toBe(false)
        expect(isItemDeleteLocked([{ pulledQty: 0, rutenExportedAt: '2026-12-18T00:00:00Z', sale: { status: 'DRAFT' } }])).toBe(true)
        expect(isItemDeleteLocked([{ pulledQty: 5, rutenExportedAt: '2026-12-18T00:00:00Z', sale: { status: 'ARCHIVED' } }])).toBe(false)
        expect(isItemDeleteLocked([])).toBe(false)
    })

    it('summarizeRutenActivity 與 hasRutenActivity 只看進行中的上架（排除已結束 ARCHIVED）', () => {
        expect(summarizeRutenActivity([{ pulledQty: 0, rutenExportedAt: null }])).toEqual({ activeQty: 0, activeExported: false, locked: false })
        expect(summarizeRutenActivity([{ pulledQty: 3, rutenExportedAt: '2026-12-18T00:00:00Z', sale: { status: 'DRAFT' } }])).toEqual({
            activeQty: 3,
            activeExported: true,
            locked: true,
        })
        expect(summarizeRutenActivity([{ pulledQty: 5, rutenExportedAt: '2026-12-18T00:00:00Z', sale: { status: 'ARCHIVED' } }])).toEqual({
            activeQty: 0,
            activeExported: false,
            locked: false,
        })

        expect(hasRutenActivity([{ pulledQty: 0, rutenExportedAt: null }])).toBe(false)
        expect(hasRutenActivity([{ pulledQty: null, rutenExportedAt: null }])).toBe(false)
        expect(hasRutenActivity([{ pulledQty: 1, rutenExportedAt: null, sale: { status: 'DRAFT' } }])).toBe(true)
        expect(hasRutenActivity([{ pulledQty: 0, rutenExportedAt: '2026-12-18T00:00:00Z', sale: { status: 'DRAFT' } }])).toBe(true)
        expect(hasRutenActivity([{ pulledQty: 5, rutenExportedAt: '2026-12-18T00:00:00Z', sale: { status: 'ARCHIVED' } }])).toBe(false)

        expect(isItemSkuLocked({ ticketCount: 0, saleItems: [{ pulledQty: 0, rutenExportedAt: null }] })).toBe(false)
        expect(isItemSkuLocked({ ticketCount: 0, saleItems: [{ pulledQty: 2, rutenExportedAt: null, sale: { status: 'DRAFT' } }] })).toBe(true)
        expect(isItemSkuLocked({ ticketCount: 0, saleItems: [{ pulledQty: 2, rutenExportedAt: '2026-12-18T00:00:00Z', sale: { status: 'ARCHIVED' } }] })).toBe(false)
        expect(isItemSkuLocked({ ticketCount: 1, saleItems: [] })).toBe(true)
    })

    it('COMMON_VARIANTS 排除單一款式與入數類，避免誘導當成標籤', () => {
        expect(COMMON_VARIANTS).not.toContain(SINGLE_VARIANT)
        expect(COMMON_VARIANTS).not.toContain('60入')
        expect(COMMON_VARIANTS).not.toContain('100入')
        expect(COMMON_VARIANTS).toContain('黑')
        expect(COMMON_VARIANTS).toContain('透明')
    })

    it('常用品名把桌墊與卡本拆成兩個獨立項目', () => {
        expect(ITEM_NAME_SUGGESTIONS).toContain('桌墊')
        expect(ITEM_NAME_SUGGESTIONS).toContain('卡本')
    })
})
