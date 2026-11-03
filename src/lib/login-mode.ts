// 測試模式開關（僅伺服器端讀取）：環境變數 TEST_LOGIN=true 時，停用 LINE 登入，改用「測試登入」
// 用於 Vercel 預覽 / 測試部署（網址每次不同，無法登記到 LINE 的 Callback URL）
export const TEST_LOGIN_ENABLED = process.env.TEST_LOGIN === 'true'

export const LOGIN_TARGET = TEST_LOGIN_ENABLED ? '/api/auth/dev-login' : '/api/auth/line/login'
