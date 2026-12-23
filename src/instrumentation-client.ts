import * as Sentry from '@sentry/nextjs'

// 瀏覽器端 Sentry 設定（Next.js 16 原生支援 src/instrumentation-client.ts）
// - 未設定 NEXT_PUBLIC_SENTRY_DSN 時完全停用，不發送任何網路請求
// - 只收前端未捕捉錯誤，關閉效能追蹤與 Session Replay（保護群友隱私、縮小 bundle、節省額度）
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
    },
})

export const onRouterTransitionStart = Sentry.captureRouterTransitionStart
