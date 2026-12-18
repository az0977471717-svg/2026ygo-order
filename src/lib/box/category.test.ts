import { describe, expect, it } from 'vitest'
import {
    ITEM_PRESETS,
    RUTEN_CATEGORY_ACCESSORY,
    RUTEN_CATEGORY_YGO,
    SINGLE_VARIANT,
    addItemVariant,
    categoryLabel,
    defaultRutenCategory,
    hasWikiImport,
    isBoxMode,
    isItemMode,
    isKnownCategory,
    isSingleVariant,
    isValidModeCategory,
    nextAutoItemCode,
    uniqueBoxCode,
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

    it('addItemVariant 加入真正款式時自動拿掉未鎖定的單一款式', () => {
        expect(addItemVariant([SINGLE_VARIANT], '黑')).toEqual(['黑'])
        expect(addItemVariant([SINGLE_VARIANT], '黑', [SINGLE_VARIANT])).toEqual([SINGLE_VARIANT, '黑'])
        expect(addItemVariant(['黑'], '白')).toEqual(['黑', '白'])
    })

    it('快選已將桌墊與卡本拆成兩個獨立項目', () => {
        const codes = ITEM_PRESETS.map((p) => p.code)
        expect(codes).toContain('PLAYMAT')
        expect(codes).toContain('BINDER')
    })
})
