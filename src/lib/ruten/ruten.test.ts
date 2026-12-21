import { describe, expect, it } from 'vitest'
import {
    DEFAULT_ITEM_RUTEN_SETTINGS,
    DEFAULT_RUTEN_SETTINGS,
    MAX_RUTEN_PRICE,
    RUTEN_CATEGORY,
    RUTEN_HEADERS,
    TITLE_MAX,
    buildDescription,
    buildRutenCsv,
    buildTitle,
    exportImage,
    photoSummary,
    sharedRefCards,
    finalRutenPrice,
    formulaPrice,
    rarityText,
    rutenImageFileName,
    validateRutenSettings,
    type RutenItem,
    type RutenSettings,
} from './ruten'

const settings = (over: Partial<RutenSettings> = {}): RutenSettings => ({ ...DEFAULT_RUTEN_SETTINGS, ...over })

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
    it('預設設定直接通過（類別固定為遊戲王，不用填）', () => {
        expect(validateRutenSettings(settings())).toBe('')
    })

    it('檢查必填與範圍', () => {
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
        expect(cells[0]).toBe(RUTEN_CATEGORY)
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

    it('周邊商品使用紙牌週邊類別碼 000500140020，料號加周邊代號前綴且單一款式省略尾綴', () => {
        const accessory = item({
            cardNumber: '001',
            name: 'KMC 第一層卡套 100入',
            nameJp: 'KMC 第一層卡套 100入',
            rarity: '單一款式',
            boxName: '第一層卡套',
            groupPrice: null,
            rutenPrice: 80,
            qty: 5,
        })
        const [, row] = parse(buildRutenCsv([accessory], DEFAULT_ITEM_RUTEN_SETTINGS, { boxCode: 'SLEEVE-1', itemMode: true }))
        const cells = row.split(',')
        expect(cells[0]).toBe('000500140020')
        expect(cells[1]).toBe('KMC 第一層卡套 100入')
        expect(cells[2]).toBe('80')
        expect(cells[3]).toBe('5')
        expect(cells[30]).toBe('SLEEVE-1-001')
    })

    it('周邊商品有多款式時標題與料號保留款式、支援 {周邊名稱} 變數且驗證露天類別編號', () => {
        const colored = item({
            cardNumber: '002',
            name: '遊戲王卡盒',
            nameJp: '遊戲王卡盒',
            rarity: '黑',
            boxName: '卡盒',
            groupPrice: null,
            rutenPrice: 150,
            qty: 3,
        })
        const [, row] = parse(
            buildRutenCsv([colored], { ...DEFAULT_ITEM_RUTEN_SETTINGS, titleTemplate: '{周邊名稱} {商品名稱} {款式}' }, { boxCode: 'DECKBOX', itemMode: true })
        )
        const cells = row.split(',')
        expect(cells[1]).toBe('卡盒 遊戲王卡盒 黑')
        expect(cells[30]).toBe('DECKBOX-002-黑')
        expect(validateRutenSettings(settings({ rutenCategory: '' }))).not.toBe('')
        expect(validateRutenSettings(settings({ rutenCategory: 'abc' }))).not.toBe('')
        expect(validateRutenSettings(settings({ rutenCategory: '000500140020' }))).toBe('')
    })
})

describe('exportImage：導出時用哪張圖（跟畫面顯示的一樣）', () => {
    it('有實卡照一律用實卡照', () => {
        const i = item({ rutenImageUrl: 'https://r2/s.jpg', refImageUrl: 'https://r2/c.jpg' })
        expect(exportImage(i)).toEqual({ url: 'https://r2/s.jpg', isRef: false })
    })

    it('沒有實卡照：用參考卡圖', () => {
        expect(exportImage(item({ refImageUrl: 'https://r2/c.jpg' }))).toEqual({ url: 'https://r2/c.jpg', isRef: true })
    })

    it('兩種圖都沒有：留空', () => {
        expect(exportImage(item())).toBeNull()
    })

    it('導出前統計：實卡照、參考圖、沒有圖', () => {
        const list = [item({ rutenImageUrl: 'a' }), item({ refImageUrl: 'b' }), item({ refImageUrl: 'c' }), item()]
        expect(photoSummary(list)).toEqual({ real: 1, ref: 2, none: 1 })
    })

    it('同一張卡兩個稀有度都用參考圖：列出卡號；有一個換了實卡照就不算', () => {
        const list = [
            item({ cardNumber: 'RV02-JP002', refImageUrl: 'b' }),
            item({ cardNumber: 'RV02-JP002', refImageUrl: 'b' }),
            item({ cardNumber: 'RV02-JP003', refImageUrl: 'c' }),
            item({ cardNumber: 'RV02-JP003', refImageUrl: 'c', rutenImageUrl: 'r' }),
        ]
        expect(sharedRefCards(list)).toEqual(['RV02-JP002'])
    })
})

describe('稀有度寫法', () => {
    const item = { cardNumber: 'MVB1-JP001', name: '測試卡', nameJp: 'テスト', rarity: 'UR', boxName: '盒' }
    const t = '遊戲王 {卡號} {卡名} {稀有度}'
    it('預設簡寫＋中文；只用中文；只用簡寫', () => {
        expect(buildTitle(t, item, { rarityStyle: 'both', rarityNames: '' })).toBe('遊戲王 MVB1-JP001 測試卡 UR 金亮')
        expect(buildTitle(t, item, { rarityStyle: 'zh', rarityNames: '' })).toBe('遊戲王 MVB1-JP001 測試卡 金亮')
        expect(buildTitle(t, item, { rarityStyle: 'code', rarityNames: '' })).toBe('遊戲王 MVB1-JP001 測試卡 UR')
    })
    it('店長改過的對照優先；改成空白或沒有對照就維持簡寫', () => {
        expect(rarityText('UR', { rarityStyle: 'both', rarityNames: '{"UR":"金字亮面"}' })).toBe('UR 金字亮面')
        expect(rarityText('UR', { rarityStyle: 'zh', rarityNames: '{"UR":""}' })).toBe('UR')
        expect(rarityText('XYZ', { rarityStyle: 'zh', rarityNames: '' })).toBe('XYZ')
        expect(rarityText('N', { rarityStyle: 'both', rarityNames: '' })).toBe('N 普卡')
        expect(rarityText('OF', { rarityStyle: 'both', rarityNames: '壞掉' })).toBe('OF 超框')
    })
    it('料號維持簡寫；CSV 的物品名稱套用寫法', () => {
        const full = { ...item, skuId: 1, groupPrice: 100, rutenPrice: null, qty: 1, rutenImageUrl: null, refImageUrl: null, exportedAt: null, exportedQty: null }
        const csv = buildRutenCsv([full], { ...DEFAULT_RUTEN_SETTINGS, rarityStyle: 'zh' })
        expect(csv).toContain('遊戲王 MVB1-JP001 測試卡 金亮')
        expect(csv).toContain('MVB1-JP001-UR')
    })
    it('驗證寫法與對照格式', () => {
        expect(validateRutenSettings({ ...DEFAULT_RUTEN_SETTINGS, rarityStyle: 'x' as never })).toBe('稀有度寫法錯誤')
        expect(validateRutenSettings({ ...DEFAULT_RUTEN_SETTINGS, rarityNames: '[1]' })).toBe('稀有度中文對照格式錯誤')
        expect(validateRutenSettings({ ...DEFAULT_RUTEN_SETTINGS, rarityNames: JSON.stringify({ UR: '一'.repeat(21) }) })).toMatch(/最多 20 個字/)
        expect(validateRutenSettings({ ...DEFAULT_RUTEN_SETTINGS, rarityNames: '{"UR":"金亮"}' })).toBe('')
    })
})
