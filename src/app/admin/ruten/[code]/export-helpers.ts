import 'client-only'

import { zipSync } from 'fflate'
import { DEFAULT_ITEM_RUTEN_SETTINGS, DEFAULT_RUTEN_SETTINGS, rutenImageFileName, type RutenItem, type RutenSettings } from '@/lib/ruten/ruten'
import { defaultRutenCategory, isItemMode } from '@/lib/box/category'
import { runPool } from '@/lib/core/pool'
import type { StockView } from './inventory-ops'

// 露天導出頁用的非畫面工具：載入預覽、上架設定存在瀏覽器、下載檔案、打包照片 ZIP

const SETTINGS_KEY = 'ruten-export-settings'
const ITEM_SETTINGS_KEY = 'ruten-export-settings-item'
export const IMAGES_ZIP_NAME = 'images.zip'

// history：已結束的露天上架（舊的上架露天，只能看當時的張數與露天價）；其他是這盒現在的庫存（一個品項一份）
// preorder：這盒的單卡預購（沒有就是 null）
// 現在的庫存每項帶 stock；歷史頁沒有（只用 RutenItem 的欄位）
export type PreviewItem = RutenItem & { stock?: StockView }
export type PreviewBox = {
    code: string
    name: string
    mode?: string
    category?: string
    history: boolean
    saleId?: number
    createdAt?: string
    preorder?: { status: string; allocatedAt: string | null; pricesLockedAt: string | null; leftoverClosedAt: string | null } | null
}
export type Preview = {
    box: PreviewBox | null
    items: PreviewItem[]
    prefilledCount: number // 開出張數還是預填、沒確認的品項數
    error: string
}

// 露天 API 的網址：帶 ?sale= 是指定的那一次上架露天，沒帶是單卡預購的剩卡
export const rutenApi = (code: string, sale: string | null) =>
    `/api/admin/boxes/${encodeURIComponent(code)}/ruten${sale ? `?sale=${encodeURIComponent(sale)}` : ''}`

export async function loadPreview(api: string): Promise<Preview> {
    try {
        const res = await fetch(api)
        const data = await res.json()
        return data.success
            ? {
                  box: data.box,
                  // 導出過的品項：導出標記旁顯示露天上掛幾張（導出張數；露天賣出同步扣）
                  items: (data.items as PreviewItem[]).map((i) => (i.stock ? { ...i, exportedQty: i.stock.exportedAt ? i.stock.listed : null } : i)),
                  prefilledCount: data.prefilledCount ?? 0,
                  error: '',
              }
            : { box: null, items: [], prefilledCount: 0, error: data.error }
    } catch (e) {
        console.error(e)
        return { box: null, items: [], prefilledCount: 0, error: '載入失敗，請稍後再試' }
    }
}

// 上架設定與公式記在這台裝置的瀏覽器，下次匯出不用重填；卡盒型錄與周邊商品分開存，互不覆蓋
type BoxKindInfo = { mode?: string | null; category?: string | null } | null | undefined

function settingsKey(box?: BoxKindInfo) {
    return isItemMode(box) ? ITEM_SETTINGS_KEY : SETTINGS_KEY
}

export function defaultSettingsFor(box?: BoxKindInfo): RutenSettings {
    const base = isItemMode(box) ? DEFAULT_ITEM_RUTEN_SETTINGS : DEFAULT_RUTEN_SETTINGS
    return { ...base, rutenCategory: defaultRutenCategory(box) }
}

const ITEM_ONLY_VARS_RE = /\{(商品名稱|款式|規格|周邊名稱|分類名稱)\}/

export function readSettings(box?: BoxKindInfo): RutenSettings {
    const defaults = defaultSettingsFor(box)
    try {
        const raw = localStorage.getItem(settingsKey(box))
        if (!raw) return defaults
        const parsed = JSON.parse(raw)
        // 露天類別編號不跨次沿用：每次開啟一律先套用這個類型的預設類別，避免改過一次後汙染後續其他卡盒／周邊
        delete parsed.rutenCategory
        // 舊版 handleExport 曾漏傳 box，可能把周邊標題範本蓋寫進遊戲王卡盒的設定；讀到周邊專屬變數時自動還原並回存
        if (!isItemMode(box) && typeof parsed.titleTemplate === 'string' && ITEM_ONLY_VARS_RE.test(parsed.titleTemplate)) {
            parsed.titleTemplate = defaults.titleTemplate
            try {
                localStorage.setItem(settingsKey(box), JSON.stringify(parsed))
            } catch {
                // 忽略儲存失敗
            }
        }
        return { ...defaults, ...parsed, rutenCategory: defaults.rutenCategory }
    } catch {
        return defaults
    }
}

export function saveSettings(s: RutenSettings, box?: BoxKindInfo) {
    try {
        const { rutenCategory: _ignore, ...persist } = s
        void _ignore
        localStorage.setItem(settingsKey(box), JSON.stringify(persist))
    } catch {
        // 無痕模式等無法儲存時，只是下次要重填
    }
}

export function downloadBlob(blob: Blob, filename: string) {
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = filename
    document.body.appendChild(a)
    a.click()
    a.remove()
    // 立刻 revoke 在部分瀏覽器會讓下載失敗，稍後再釋放
    setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

// 從 R2 抓照片打包成 ZIP（JPEG 已壓縮過，ZIP 不再壓縮）；任何一張抓不到就整包失敗，避免 CSV 對不到圖檔
// 每個品項一張：實卡照，沒有的用參考卡圖（lib/ruten/ruten exportImage）
export type ZipImage = { item: RutenItem; url: string; isRef: boolean }

// onProgress：下載完幾張（畫面顯示「下載照片 37 / 300」），全部下載完後以 done = null 表示開始打包
export async function buildImagesZip(images: ZipImage[], onProgress?: (done: number | null, total: number) => void): Promise<Blob> {
    const files: Record<string, Uint8Array> = {}
    let done = 0
    onProgress?.(0, images.length)
    await runPool(images, 4, async ({ item, url, isRef }) => {
        // no-store：避免拿到縮圖顯示時快取、沒有 CORS 標頭的回應
        const res = await fetch(url, { cache: 'no-store' })
        if (!res.ok) throw new Error(`${item.cardNumber} ${item.rarity} 的${isRef ? '參考卡圖' : '照片'}下載失敗（HTTP ${res.status}）`)
        files[rutenImageFileName(item.skuId)] = new Uint8Array(await res.arrayBuffer())
        onProgress?.(++done, images.length)
    })
    onProgress?.(null, images.length)
    // 讓畫面先顯示「打包中」再開始（打包是同步的，會佔住畫面一下）
    await new Promise((r) => setTimeout(r, 0))
    const zipped = zipSync(files, { level: 0 })
    return new Blob([zipped.buffer as ArrayBuffer], { type: 'application/zip' })
}

export const shortDate = (iso: string) => {
    const d = new Date(iso)
    return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}
