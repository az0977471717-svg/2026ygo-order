import { describe, expect, it } from 'vitest'
import {
    DEFAULT_RUTEN_SETTINGS,
    MAX_RUTEN_PRICE,
    RUTEN_HEADERS,
    TITLE_MAX,
    buildDescription,
    buildRutenCsv,
    buildTitle,
    exportImage,
    finalRutenPrice,
    formulaPrice,
    rutenImageFileName,
    validateRutenSettings,
    type RutenItem,
    type RutenSettings,
} from './ruten'

const settings = (over: Partial<RutenSettings> = {}): RutenSettings => ({ ...DEFAULT_RUTEN_SETTINGS, category: '0011000100', ...over })

const item = (over: Partial<RutenItem> = {}): RutenItem => ({
    skuId: 12,
    cardNumber: 'IMPH-JP002',
    name: '太陽神的處刑人',
    nameJp: '太陽神の処刑人',
    rarity: 'SER',
    boxName: '王者之擊',
    groupPrice: 100,
    rutenPrice: null,
    qty: 3,
    rutenImageUrl: null,
    refImageUrl: null,
    exportedAt: null,
    exportedQty: null,
    ...over,
})

describe('露天價', () => {
    it('預設設定等於群友價', () => {
        expect(formulaPrice(100, settings())).toBe(100)
    })

    it('倍率 + 加價，依取整單位無條件進位', () => {
        expect(formulaPrice(100, settings({ priceRate: '1.2', priceAdd: '15', roundTo: '10' }))).toBe(140) // 135 → 140
        expect(formulaPrice(101, settings({ roundTo: '100' }))).toBe(200)
    })

    it('浮點誤差不會多進位（100 × 1.1 = 110，不是 111）', () => {
        expect(formulaPrice(100, settings({ priceRate: '1.1' }))).toBe(110)
    })

    it('不低於最低價、不低於 0、不超過上限', () => {
        expect(formulaPrice(10, settings({ minPrice: '50' }))).toBe(50)
        expect(formulaPrice(10, settings({ priceAdd: '-100' }))).toBe(0)
        expect(formulaPrice(MAX_RUTEN_PRICE, settings({ priceRate: '2' }))).toBe(MAX_RUTEN_PRICE)
    })

    it('群友價未定價時算不出露天價', () => {
        expect(formulaPrice(null, settings())).toBeNull()
    })

    it('個別指定的露天價優先於公式', () => {
        expect(finalRutenPrice({ groupPrice: 100, rutenPrice: 333 }, settings({ priceRate: '2' }))).toBe(333)
        expect(finalRutenPrice({ groupPrice: null, rutenPrice: 333 }, settings())).toBe(333)
        expect(finalRutenPrice({ groupPrice: 100, rutenPrice: null }, settings({ priceRate: '2' }))).toBe(200)
    })
})

describe('物品名稱與說明', () => {
    it('代入變數並合併多餘空白', () => {
        expect(buildTitle('遊戲王  {卡號} {卡名}  {稀有度}', item())).toBe('遊戲王 IMPH-JP002 太陽神的處刑人 SER')
        expect(buildTitle('{日文名}／{盒名}', item())).toBe('太陽神の処刑人／王者之擊')
    })

    it('名稱依字元截斷到上限，不會切壞中文', () => {
        const title = buildTitle('{卡名}', item({ name: '長'.repeat(TITLE_MAX + 10) }))
        expect([...title]).toHaveLength(TITLE_MAX)
    })

    it('說明代入變數並保留換行與 HTML', () => {
        expect(buildDescription('<p>{卡號}</p>\n{稀有度}', item())).toBe('<p>IMPH-JP002</p>\nSER')
    })
})

describe('validateRutenSettings', () => {
    it('預設設定填好類別就通過', () => {
        expect(validateRutenSettings(settings())).toBe('')
    })

    it('檢查必填與範圍', () => {
        expect(validateRutenSettings(settings({ category: '' }))).toContain('類別')
        expect(validateRutenSettings(settings({ location: '火星' }))).toContain('所在地')
        expect(validateRutenSettings(settings({ titleTemplate: '  ' }))).toContain('物品名稱')
        expect(validateRutenSettings(settings({ priceRate: '0' }))).toContain('倍率')
        expect(validateRutenSettings(settings({ priceAdd: '1.5' }))).toContain('加價')
        expect(validateRutenSettings(settings({ roundTo: '5' }))).toContain('取整')
        expect(validateRutenSettings(settings({ minPrice: '-1' }))).toContain('最低價')
    })
})

describe('buildRutenCsv', () => {
    const parse = (csv: string) => csv.trimEnd().split('\r\n')

    it('第一列是露天範本標題，CRLF 換行', () => {
        const lines = parse(buildRutenCsv([], settings()))
        expect(lines).toEqual([RUTEN_HEADERS.join(',')])
        expect(buildRutenCsv([], settings()).endsWith('\r\n')).toBe(true)
    })

    it('每列欄位數和標題相同，帶入價格、數量、料號', () => {
        const [, row] = parse(buildRutenCsv([item()], settings()))
        const cells = row.split(',')
        expect(cells).toHaveLength(RUTEN_HEADERS.length)
        expect(cells[0]).toBe('0011000100')
        expect(cells[2]).toBe('100')
        expect(cells[3]).toBe('3')
        expect(cells[30]).toBe('IMPH-JP002-SER')
    })

    it('有照片才在「圖片1」填檔名，沒照片留空', () => {
        const [, withPhoto, noPhoto] = parse(buildRutenCsv([item({ rutenImageUrl: 'https://r2/x.jpg' }), item({ skuId: 13 })], settings()))
        expect(withPhoto.split(',')[7]).toBe(rutenImageFileName(12))
        expect(rutenImageFileName(12)).toBe('s12.jpg')
        expect(noPhoto.split(',')[7]).toBe('')
    })

    it('算不出露天價的品項略過', () => {
        const lines = parse(buildRutenCsv([item({ groupPrice: null }), item({ skuId: 13 })], settings()))
        expect(lines).toHaveLength(2)
    })

    it('含逗號、引號、換行的欄位會加引號跳脫', () => {
        const csv = buildRutenCsv([item()], settings({ description: '他說"好",\n再見' }))
        expect(csv).toContain('"他說""好"",\n再見"')
    })
})

describe('exportImage：導出時用哪張圖', () => {
    it('有實卡照一律用實卡照，不管有沒有選參考卡圖', () => {
        const i = item({ rutenImageUrl: 'https://r2/s.jpg', refImageUrl: 'https://r2/c.jpg' })
        expect(exportImage(i, true)).toEqual({ url: 'https://r2/s.jpg', isRef: false })
        expect(exportImage(i, false)).toEqual({ url: 'https://r2/s.jpg', isRef: false })
    })

    it('沒有實卡照：選了用參考卡圖才補，否則留空', () => {
        const i = item({ refImageUrl: 'https://r2/c.jpg' })
        expect(exportImage(i, true)).toEqual({ url: 'https://r2/c.jpg', isRef: true })
        expect(exportImage(i, false)).toBeNull()
    })

    it('兩種圖都沒有：留空', () => {
        expect(exportImage(item(), true)).toBeNull()
    })
})
