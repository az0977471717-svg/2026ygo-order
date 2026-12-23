import * as Sentry from '@sentry/nextjs'

// Edge runtime Sentry 設定（由 src/instrumentation.ts 載入）
// - 未設定 NEXT_PUBLIC_SENTRY_DSN 時完全停用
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
})
