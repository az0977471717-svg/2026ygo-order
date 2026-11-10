import 'server-only'

// 測試模式開關（僅伺服器端讀取）：環境變數 TEST_LOGIN=true 時，停用 LINE 登入，改用「測試登入」
// 用於 Vercel 預覽 / 測試部署（網址每次不同，無法登記到 LINE 的 Callback URL）
export const TEST_LOGIN_ENABLED = process.env.TEST_LOGIN === 'true'

// 測試登入通行碼：測試登入可以選「管理員」，沒有通行碼等於拿到網址的人都能當管理員
// （可以改資料、用 R2 上傳照片，R2 超過免費額度要付費）
// - 部署後（next build / Vercel）一律必填，且至少 TEST_PASSCODE_MIN 字；沒設或太短時測試登入整個停用
// - 本機開發（npm run dev）可以不設，方便自己測試
export const TEST_LOGIN_PASSCODE = process.env.TEST_LOGIN_PASSCODE ?? ''
export const TEST_PASSCODE_MIN = 12
const IS_LOCAL_DEV = process.env.NODE_ENV !== 'production'

// 部署後通行碼沒設或太短：測試登入停用（頁面顯示設定說明，登入 API 拒絕）
export const TEST_LOGIN_MISCONFIGURED = TEST_LOGIN_ENABLED && !IS_LOCAL_DEV && TEST_LOGIN_PASSCODE.length < TEST_PASSCODE_MIN

// 登入時要不要輸入通行碼：部署後一律要；本機有設才要
export const TEST_LOGIN_PASSCODE_REQUIRED = TEST_LOGIN_ENABLED && (!IS_LOCAL_DEV || TEST_LOGIN_PASSCODE.length > 0)

// 測試模式：導到測試登入頁（可選管理員 / 群友與暱稱）；正式：LINE 登入
export const LOGIN_TARGET = TEST_LOGIN_ENABLED ? '/test-login' : '/api/auth/line/login'
