import 'server-only'

// 測試模式開關（僅伺服器端讀取）：環境變數 TEST_LOGIN=true 時，停用 LINE 登入，改用「測試登入」
// 用於 Vercel 預覽 / 測試部署（網址每次不同，無法登記到 LINE 的 Callback URL）
export const TEST_LOGIN_ENABLED = process.env.TEST_LOGIN === 'true'

// 測試登入通行碼：測試登入可以選「管理員」，沒有通行碼等於拿到網址的人都能當管理員
// （可以改資料、用 R2 上傳照片，R2 超過免費額度要付費）
// - 部署後（next build / Vercel）一律必填，沒設時測試登入整個停用；長度不強制，建議 12 字以上的亂數
// - 本機開發（npm run dev）可以不設，方便自己測試
export const TEST_LOGIN_PASSCODE = process.env.TEST_LOGIN_PASSCODE ?? ''
const IS_LOCAL_DEV = process.env.NODE_ENV !== 'production'

// 部署後沒設通行碼：測試登入停用（頁面顯示設定說明，登入 API 拒絕）
export const TEST_LOGIN_MISCONFIGURED = TEST_LOGIN_ENABLED && !IS_LOCAL_DEV && TEST_LOGIN_PASSCODE.length === 0

// 登入時要不要輸入通行碼：部署後一律要；本機有設才要
export const TEST_LOGIN_PASSCODE_REQUIRED = TEST_LOGIN_ENABLED && (!IS_LOCAL_DEV || TEST_LOGIN_PASSCODE.length > 0)

// 測試模式：導到測試登入頁（可選管理員 / 群友與暱稱）；正式：LINE 登入
export const LOGIN_TARGET = TEST_LOGIN_ENABLED ? '/test-login' : '/api/auth/line/login'

// 登入前暫存「要導回的站內頁面」cookie 名稱
export const LINE_NEXT_COOKIE = 'line_oauth_next'

// 驗證登入後導回的站內相對路徑（防 Open Redirect：只允許單一 / 開頭且排除 API 與登入／維護頁）
export function safeReturnPath(raw: string | null): string | null {
    if (!raw || !raw.startsWith('/') || raw.startsWith('//') || raw.startsWith('/\\')) return null
    if (raw.startsWith('/api/') || raw.startsWith('/test-login') || raw.startsWith('/maintenance')) return null
    return raw
}
