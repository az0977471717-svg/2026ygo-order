// 露天拍賣「Excel 大量上架」CSV（ruten_auction_new.csv）
// 欄位依露天範本 ruten_auction_new.xlsx 第 19 列（共 34 欄），檔案第一列就是這列標題
// 此檔不 import prisma / iconv，前台設定頁也會使用
//
// 露天價與群友價分開：露天價 = 個別指定的露天價（card_skus.ruten_price）
//                       沒指定時 = 群友價 × 倍率 + 加價，依取整單位無條件進位，且不低於最低價
// 群友的帳單、結帳只看群友價，露天價只在匯出時使用

import { RUTEN_CATEGORY_ACCESSORY, RUTEN_CATEGORY_YGO, isSingleVariant } from '@/lib/box/category'

export const RUTEN_HEADERS = [
    '類別(必填)', '物品名稱(必填)', '商品價格(必填)', '數量(必填)', '自訂賣場分類', '物品說明', '物品新舊',
    '圖片1', '圖片2', '圖片3', '物品所在地', '評價總分需大於', '差勁評價需小於', '棄單不可超過次數',
    '手工製品', '附禮盒/提袋', '原廠保固', '賣家保固', '到府安裝', 'DIY安裝', '專櫃正品', '公司貨',
    '平行輸入', '可開發票', '可開收據', '附保證書', '附鑑定書', '有多種尺寸', '有多種顏色', '海外運送',
    '賣家自用料號', '備貨狀態', '預計出貨年月(若備貨狀態為2，則必填)', '較長備商品出貨天數(若備貨狀態為6，則必填)',
] as const

export const RUTEN_LOCATIONS = [
    '台北市', '新北市', '基隆市', '宜蘭縣', '桃園市', '新竹市', '新竹縣', '苗栗縣', '台中市', '彰化縣', '南投縣',
    '嘉義市', '嘉義縣', '雲林縣', '台南市', '高雄市', '屏東縣', '花蓮縣', '台東縣', '澎湖縣', '金門縣', '連江縣',
]

export const RUTEN_CONDITIONS = ['全新', '二手(使用過)', '物品中描述']

// 剩卡是現貨，只開放不需要額外日期的備貨狀態
export const RUTEN_STOCK_STATUS: Record<string, string> = {
    '3': '24 小時內出貨',
    '1': '3 天內出貨',
    '4': '7 天內出貨',
    '0': '14 天內出貨',
    '5': '21 天內出貨',
}

export const TITLE_MAX = 60
export const MAX_RUTEN_PRICE = 9_999_999
export const ROUND_UNITS = ['1', '10', '100']
export const ITEM_CODE_MAX = 50

// 露天主圖（每個品項一張實卡照片）：瀏覽器先縮圖成 JPEG 再上傳，正常約 200KB
export const RUTEN_IMAGE_MAX_BYTES = 2 * 1024 * 1024

// images.zip 內的檔名，CSV「圖片1」填同一個名字
// 露天規定：檔名英文小寫、限 .jpg / .png；ZIP 打開要直接看到圖片（不能包資料夾）
export function rutenImageFileName(skuId: number) {
    return `s${skuId}.jpg`
}

// 露天預設類別編號：玩具公仔 → 紙牌遊戲 → 遊戲王（周邊預設 000500140020 紙牌週邊，見 lib/box/category）
export const RUTEN_CATEGORY = RUTEN_CATEGORY_YGO

export type RutenSettings = {
    rutenCategory: string // 露天類別編號（必填，例：000500140001 遊戲王、000500140020 紙牌週邊）
    storeCategory: string // 自訂賣場分類編號（選填）
    location: string // 物品所在地（選填）
    condition: string // 物品新舊
    stockStatus: string // 備貨狀態
    titleTemplate: string // 物品名稱範本
    description: string // 物品說明（可用 HTML，選填）
    encoding: 'big5' | 'utf8'
    // 露天價公式（沒有個別指定露天價的品項使用）
    priceRate: string // 倍率，例 1.2
    priceAdd: string // 加價（元，可為負數）
    roundTo: string // 取整單位：1 / 10 / 100，無條件進位
    minPrice: string // 最低價
    // 稀有度寫法（只影響物品名稱與說明的 {稀有度}；料號維持簡寫，已上架的商品才對得上）
    rarityStyle: RarityStyle
    rarityNames: string // 稀有度中文對照，JSON 物件字串（例 {"UR":"金亮"}）；空字串或沒列到的稀有度維持簡寫
}

// code：只用簡寫（UR）；both：簡寫＋中文（UR 金亮）；zh：只用中文（金亮）
export type RarityStyle = 'code' | 'both' | 'zh'
export const RARITY_STYLES: { value: RarityStyle; label: string }[] = [
    { value: 'code', label: '只用簡寫' },
    { value: 'both', label: '簡寫＋中文' },
    { value: 'zh', label: '只用中文' },
]
// 台灣賣場常見叫法，店長可以在導出頁改；不確定的不預填（空白＝維持簡寫）
// OF＝Overframe（超框）：卡面設計（插畫衝出框外），常和 UR、PSER 搭配
export const DEFAULT_RARITY_NAMES: Record<string, string> = {
    N: '普卡',
    R: '銀字',
    SR: '亮面',
    UR: '金亮',
    SE: '半鑽',
    SER: '半鑽',
    PSER: '白鑽',
    UL: '浮雕',
    HR: '雷射',
    QCSER: '25th金鑽',
    OF: '超框',
}
export const RARITY_NAME_MAX = 20

// 讀出對照表：設定沒有的稀有度用預設；格式壞掉時整個用預設
export function parseRarityNames(raw: string): Record<string, string> {
    try {
        const parsed: unknown = raw ? JSON.parse(raw) : {}
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { ...DEFAULT_RARITY_NAMES }
        const out: Record<string, string> = { ...DEFAULT_RARITY_NAMES }
        for (const [k, v] of Object.entries(parsed)) if (typeof v === 'string') out[k] = v.trim()
        return out
    } catch {
        return { ...DEFAULT_RARITY_NAMES }
    }
}

// 物品名稱與說明裡的稀有度文字；沒有中文對照時維持簡寫
export function rarityText(rarity: string, s: Pick<RutenSettings, 'rarityStyle' | 'rarityNames'>) {
    const zh = s.rarityStyle === 'code' ? '' : (parseRarityNames(s.rarityNames)[rarity] ?? '')
    if (!zh) return rarity
    return s.rarityStyle === 'zh' ? zh : `${rarity} ${zh}`
}

export const DEFAULT_RUTEN_SETTINGS: RutenSettings = {
    rutenCategory: RUTEN_CATEGORY_YGO,
    storeCategory: '',
    location: '',
    condition: '全新',
    stockStatus: '1',
    titleTemplate: '遊戲王 {卡號} {卡名} {稀有度}',
    description: '',
    encoding: 'big5',
    // 預設等於群友價，請依露天手續費、包材與運費成本調整
    priceRate: '1',
    priceAdd: '0',
    roundTo: '1',
    minPrice: '0',
    rarityStyle: 'both',
    rarityNames: '',
}

// 周邊商品的預設露天設定（類別：紙牌週邊 000500140020；標題不含「遊戲王」與卡號）
export const DEFAULT_ITEM_RUTEN_SETTINGS: RutenSettings = {
    ...DEFAULT_RUTEN_SETTINGS,
    rutenCategory: RUTEN_CATEGORY_ACCESSORY,
    titleTemplate: '{商品名稱} {款式}',
    rarityStyle: 'code', // 周邊的款式（例：黑、白）不是稀有度，不轉換
}

export type RutenItem = {
    skuId: number
    cardNumber: string
    name: string // 顯示名稱：有中文名用中文名，沒有用日文名
    nameJp: string // 日文官方卡名
    rarity: string
    boxName: string
    groupPrice: number | null // 群友價（後台定價）
    shopPrice?: number | null // 群內現貨價（品項上）；露天公式的基準價 = 現貨價 ?? 群友價（basePrice）
    rutenPrice: number | null // 個別指定的露天價；null = 用公式
    qty: number
    rutenImageUrl: string | null // 露天主圖（這個稀有度的實卡照片）；null = 沒有照片，「圖片1」留空，之後到露天後台補
    refImageUrl: string | null // 參考卡圖（卡片管理的卡圖，一張卡一張、不分稀有度）；只列存在自家 R2 的（外部網址瀏覽器抓不到、無法打包）
    exportedAt: string | null // 最後一次導出露天的時間；null = 沒導出過
    exportedQty: number | null // 最後一次導出時的張數
}

// 公式算出的露天價；群友價未定價時回傳 null
export function formulaPrice(groupPrice: number | null, s: RutenSettings): number | null {
    if (groupPrice === null) return null
    const rate = Number(s.priceRate)
    const add = Number(s.priceAdd)
    const unit = Number(s.roundTo)
    const min = Number(s.minPrice)
    // 先四捨五入到小數兩位，避免 100 × 1.1 = 110.00000000000001 被進位成 111
    const raw = Math.round((groupPrice * rate + add) * 100) / 100
    const rounded = Math.ceil(raw / unit) * unit
    return Math.min(MAX_RUTEN_PRICE, Math.max(min, rounded, 0))
}

// 實際上架價：個別指定優先，否則用公式
// 露天公式的基準價：調過現貨價（或周邊只有現貨價）就用現貨價，沒有就用群友價
export const basePrice = (item: Pick<RutenItem, 'groupPrice' | 'shopPrice'>) => item.shopPrice ?? item.groupPrice

export function finalRutenPrice(item: Pick<RutenItem, 'groupPrice' | 'shopPrice' | 'rutenPrice'>, s: RutenSettings) {
    return item.rutenPrice ?? formulaPrice(basePrice(item), s)
}

// 物品名稱與物品說明範本可用的變數：{卡名} 有中文名用中文名、沒有用日文名；{日文名} 固定用日文官方卡名
// 周邊模式提供對應別名：{編號}、{商品名稱}、{款式}、{周邊名稱}（保留相容 {規格}、{分類名稱}）；單一款式時款式自動略過
export const TITLE_VARS = ['{卡號}', '{卡名}', '{日文名}', '{稀有度}', '{盒名}']
export const ITEM_TITLE_VARS = ['{編號}', '{商品名稱}', '{款式}', '{周邊名稱}']

type TemplateItem = Pick<RutenItem, 'cardNumber' | 'name' | 'nameJp' | 'rarity' | 'boxName'>
type RarityOpts = Pick<RutenSettings, 'rarityStyle' | 'rarityNames'>

// rarity：給了就依稀有度寫法轉換 {稀有度}（{款式}、{規格} 是周邊用的，不轉換）
function fill(template: string, item: TemplateItem, rarity?: RarityOpts) {
    const variant = isSingleVariant(item.rarity) ? '' : item.rarity
    const rarityVar = variant && rarity ? rarityText(variant, rarity) : variant
    return template
        .replaceAll('{卡號}', item.cardNumber)
        .replaceAll('{編號}', item.cardNumber)
        .replaceAll('{卡名}', item.name)
        .replaceAll('{商品名稱}', item.name)
        .replaceAll('{日文名}', item.nameJp)
        .replaceAll('{稀有度}', rarityVar)
        .replaceAll('{款式}', variant)
        .replaceAll('{規格}', variant)
        .replaceAll('{盒名}', item.boxName)
        .replaceAll('{周邊名稱}', item.boxName)
        .replaceAll('{分類名稱}', item.boxName)
}

// 依字元（不是 byte）截斷，避免切壞中文
const truncate = (s: string, max: number) => [...s].slice(0, max).join('')

export function buildTitle(template: string, item: TemplateItem, rarity?: RarityOpts) {
    return truncate(fill(template, item, rarity).replace(/\s+/g, ' ').trim(), TITLE_MAX)
}

// 物品說明：每項帶入自己的卡號、卡名等，避免每項說明完全相同（露天禁止大量相同圖文刊登不同商品）
// 說明可用 HTML、可換行，保留原本的空白與換行
export function buildDescription(template: string, item: TemplateItem, rarity?: RarityOpts) {
    return fill(template, item, rarity)
}

// 回傳設定錯誤訊息；沒有錯誤回傳空字串
export function validateRutenSettings(s: RutenSettings) {
    if (!/^\d{1,30}$/.test(s.rutenCategory)) return '露天類別編號需為數字（例如 000500140001 或 000500140020）'
    if (s.storeCategory && !/^\d{1,30}$/.test(s.storeCategory)) return '自訂賣場分類需為數字編號'
    if (s.location && !RUTEN_LOCATIONS.includes(s.location)) return '物品所在地不在露天的選項中'
    if (!RUTEN_CONDITIONS.includes(s.condition)) return '物品新舊不在露天的選項中'
    if (!(s.stockStatus in RUTEN_STOCK_STATUS)) return '備貨狀態錯誤'
    if (!s.titleTemplate.trim()) return '請填寫物品名稱範本'
    if (s.encoding !== 'big5' && s.encoding !== 'utf8') return '編碼錯誤'
    const rate = Number(s.priceRate)
    if (!s.priceRate.trim() || !Number.isFinite(rate) || rate < 0.1 || rate > 10) return '倍率需介於 0.1 ~ 10'
    const add = Number(s.priceAdd)
    if (!Number.isInteger(add) || Math.abs(add) > 99_999) return '加價需為 -99999 ~ 99999 的整數'
    if (!ROUND_UNITS.includes(s.roundTo)) return '取整單位錯誤'
    const min = Number(s.minPrice)
    if (!Number.isInteger(min) || min < 0 || min > MAX_RUTEN_PRICE) return '最低價需為 0 以上的整數'
    if (!RARITY_STYLES.some((r) => r.value === s.rarityStyle)) return '稀有度寫法錯誤'
    if (s.rarityNames) {
        try {
            const parsed: unknown = JSON.parse(s.rarityNames)
            if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return '稀有度中文對照格式錯誤'
            if (Object.values(parsed).some((v) => typeof v !== 'string' || [...v].length > RARITY_NAME_MAX))
                return `稀有度中文最多 ${RARITY_NAME_MAX} 個字`
        } catch {
            return '稀有度中文對照格式錯誤'
        }
    }
    return ''
}

function csvCell(value: string | number) {
    const s = String(value)
    return /[",\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s
}

// 賣家自用料號：周邊的編號每個周邊都從 001 起編，加上周邊代號（例 SLEEVE-1-001、DECKBOX-002-黑）避免跨周邊撞名
export function buildRutenItemCode(item: Pick<RutenItem, 'cardNumber' | 'rarity'>, opts?: { boxCode?: string; itemMode?: boolean }) {
    const code = opts?.boxCode?.trim()
    const base =
        opts?.itemMode && code && !item.cardNumber.toUpperCase().startsWith(`${code.toUpperCase()}-`)
            ? `${code}-${item.cardNumber}`
            : item.cardNumber
    const raw = isSingleVariant(item.rarity) ? base : `${base}-${item.rarity}`
    return truncate(raw, ITEM_CODE_MAX)
}

// 產生 CSV 文字（CRLF 換行，同 Excel 另存的格式）；算不出露天價的品項略過
export function buildRutenCsv(items: RutenItem[], s: RutenSettings, opts?: { boxCode?: string; itemMode?: boolean }) {
    const rows: (string | number)[][] = [[...RUTEN_HEADERS]]
    for (const item of items) {
        const price = finalRutenPrice(item, s)
        if (price === null) continue
        const row: (string | number)[] = new Array(RUTEN_HEADERS.length).fill('')
        row[0] = s.rutenCategory || RUTEN_CATEGORY
        row[1] = buildTitle(s.titleTemplate, item, s)
        row[2] = price
        row[3] = Math.min(item.qty, 9999)
        row[4] = s.storeCategory
        row[5] = buildDescription(s.description, item, s)
        row[6] = s.condition
        // 露天主圖必須是圖片檔：填 images.zip 內的檔名；沒有照片留空，上架後到露天後台補
        row[7] = item.rutenImageUrl ? rutenImageFileName(item.skuId) : ''
        row[10] = s.location
        row[30] = buildRutenItemCode(item, opts)
        row[31] = s.stockStatus
        rows.push(row)
    }
    return rows.map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n'
}

// 露天查價：用卡號搜尋，價格由低到高（露天的排序參數 prc/ac）
// openExternalBrowser=1：在 LINE 內建瀏覽器點開時，LINE 會改用手機的瀏覽器開啟（平台本身仍留在原處）
export function rutenSearchUrl(keyword: string) {
    return `https://www.ruten.com.tw/search/${encodeURIComponent(keyword.trim())}/?sort=prc%2Fac&openExternalBrowser=1`
}

// 這個品項用哪張圖（露天導出頁顯示的就是導出的）：有實卡照用實卡照，沒有就用參考卡圖；都沒有回傳 null（「圖片1」留空）
// 參考卡圖是卡片管理的卡圖，換實卡照、拿掉實卡照都不會動到它
export function exportImage(item: Pick<RutenItem, 'rutenImageUrl' | 'refImageUrl'>): { url: string; isRef: boolean } | null {
    if (item.rutenImageUrl) return { url: item.rutenImageUrl, isRef: false }
    if (item.refImageUrl) return { url: item.refImageUrl, isRef: true }
    return null
}

// 導出前的圖片統計：實卡照、參考圖、沒有圖各幾項
export function photoSummary(items: Pick<RutenItem, 'rutenImageUrl' | 'refImageUrl'>[]) {
    const out = { real: 0, ref: 0, none: 0 }
    for (const i of items) {
        const img = exportImage(i)
        if (!img) out.none++
        else if (img.isRef) out.ref++
        else out.real++
    }
    return out
}

// 同一張卡有兩個以上品項（不同稀有度）都用參考圖的卡號：參考圖不分稀有度，露天上會是同一張圖
export function sharedRefCards(items: Pick<RutenItem, 'cardNumber' | 'rutenImageUrl' | 'refImageUrl'>[]): string[] {
    const count = new Map<string, number>()
    for (const i of items) if (exportImage(i)?.isRef) count.set(i.cardNumber, (count.get(i.cardNumber) ?? 0) + 1)
    return [...count].filter(([, n]) => n > 1).map(([c]) => c)
}
