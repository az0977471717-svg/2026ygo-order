// 驗證登入後導回的站內相對路徑（防 Open Redirect）；前後端共用（不能 import server-only 的東西）
// - 有控制字元或反斜線一律不收：瀏覽器解析網址時會刪掉 tab / 換行、把 \ 當成 /，
//   「/<tab>/evil.com」「/\evil.com」檢查時像站內路徑，跳轉時卻變成 //evil.com（外部網站）
// - 用 URL 解析後確認仍在同一個站，並以解析後的路徑排除 API 與登入／維護頁
// - 回傳解析後的路徑＋查詢＋#，不回傳原字串
const BASE = 'https://placeholder.local'
const BLOCKED_PREFIXES = ['/api/', '/test-login', '/maintenance']

export function safeReturnPath(raw: string | null | undefined): string | null {
    // eslint-disable-next-line no-control-regex -- 刻意檢查控制字元
    if (!raw || /[\x00-\x1f\x7f\\]/.test(raw)) return null
    if (!raw.startsWith('/') || raw.startsWith('//')) return null
    let url: URL
    try {
        url = new URL(raw, BASE)
    } catch {
        return null
    }
    if (url.origin !== BASE) return null
    if (url.pathname === '/api' || BLOCKED_PREFIXES.some((p) => url.pathname.startsWith(p))) return null
    return `${url.pathname}${url.search}${url.hash}`
}
