// 卡盒的官方商品頁網址（例：https://www.yugioh-card.com/japan/products/paso/）
// 預購時卡盒還沒發售，官方資料庫查不到新卡；官方商品頁會陸續公開卡圖，卡盒頁放連結讓群友點去看
// - 只接受官方網站 yugioh-card.com（https），避免在群友看的頁面放任意連結
// - 空白 = 不設定（null）
// 此檔前後台共用，不可 import prisma

export const OFFICIAL_SITE = 'https://www.yugioh-card.com'
export const OFFICIAL_PRODUCTS_URL = `${OFFICIAL_SITE}/japan/products/`
const MAX_OFFICIAL_URL = 300
const ALLOWED_HOSTS = ['www.yugioh-card.com', 'yugioh-card.com']

// 官方商品頁的網址慣例：卡盒代號轉小寫（RV02 → /japan/products/rv02/、PASO → /paso/、27PP → /27pp/）
// 只用來猜，要先確認頁面存在（fetchOfficialProductUrl）才帶入
export function guessOfficialUrl(code: string): string | null {
    return /^[A-Za-z0-9]{1,32}$/.test(code) ? `${OFFICIAL_PRODUCTS_URL}${code.toLowerCase()}/` : null
}

export type OfficialUrlResult = { ok: true; url: string | null } | { ok: false; error: string }

export function parseOfficialUrl(input: unknown): OfficialUrlResult {
    const raw = typeof input === 'string' ? input.trim() : ''
    if (!raw) return { ok: true, url: null }
    if (raw.length > MAX_OFFICIAL_URL) return { ok: false, error: `官方商品頁網址太長（限 ${MAX_OFFICIAL_URL} 字）` }
    let url: URL
    try {
        url = new URL(raw)
    } catch {
        return { ok: false, error: '官方商品頁網址格式錯誤' }
    }
    if (url.protocol !== 'https:' || !ALLOWED_HOSTS.includes(url.hostname) || url.username || url.password) {
        return { ok: false, error: `官方商品頁只接受 ${OFFICIAL_SITE} 的網址，例：${OFFICIAL_PRODUCTS_URL}paso/` }
    }
    return { ok: true, url: url.toString() }
}
