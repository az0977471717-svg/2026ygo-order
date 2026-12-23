import * as Sentry from '@sentry/nextjs'

// Node.js 伺服器端 Sentry 設定（由 src/instrumentation.ts 載入）
// - 未設定 NEXT_PUBLIC_SENTRY_DSN 時完全停用，本機開發與朋友站零開銷
// - 只收錯誤與 console.warn / console.error（30 天留存），關閉效能追蹤以節省額度與避免額外負擔
// - 不傳個資、cookie、查詢參數與請求內文（dataCollection 關閉敏感欄位）
const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN?.trim()

Sentry.init({
    dsn,
    enabled: Boolean(dsn),
    tracesSampleRate: 0,
    dataCollection: {
        userInfo: false,
        cookies: false,
        httpHeaders: false,
        httpBodies: [],
        urlQueryParams: false,
        databaseQueryData: false,
    },
    integrations: [Sentry.consoleLoggingIntegration({ levels: ['warn', 'error'] })],
    _experiments: { agentSetupComplete: true },
})
