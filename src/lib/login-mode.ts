import 'server-only'

// 測試模式開關（僅伺服器端讀取）：環境變數 TEST_LOGIN=true 時，停用 LINE 登入，改用「測試登入」
// 用於 Vercel 預覽 / 測試部署（網址每次不同，無法登記到 LINE 的 Callback URL）
export const TEST_LOGIN_ENABLED = process.env.TEST_LOGIN === 'true'

// 測試登入通行碼（選填）：有設定時，測試登入頁要輸入通行碼才能登入，避免拿到網址的人直接取得管理員權限
export const TEST_LOGIN_PASSCODE = process.env.TEST_LOGIN_PASSCODE ?? ''

// 測試模式：導到測試登入頁（可選管理員 / 群友與暱稱）；正式：LINE 登入
export const LOGIN_TARGET = TEST_LOGIN_ENABLED ? '/test-login' : '/api/auth/line/login'
