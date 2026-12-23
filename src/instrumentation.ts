import * as Sentry from '@sentry/nextjs'
import type { Instrumentation } from 'next'
import { sendErrorAlert } from '@/lib/core/alert'

// Next.js 伺服器端全域初始化：依執行環境載入 Sentry 設定（未設 NEXT_PUBLIC_SENTRY_DSN 時為停用）
export async function register() {
    if (process.env.NEXT_RUNTIME === 'nodejs') {
        await import('./sentry.server.config')
    }
    if (process.env.NEXT_RUNTIME === 'edge') {
        await import('./sentry.edge.config')
    }
}

// Next.js 伺服器端全域未捕捉錯誤掛鉤（涵蓋頁面 render 崩潰、未 catch 的 API 與 proxy 例外）
// - Sentry 與 Discord Webhook 各自依環境變數獨立開關，沒設就安靜略過
// - 絕不查詢資料庫（不喚醒 Neon）
export const onRequestError: Instrumentation.onRequestError = async (error, request, context) => {
    await Promise.all([
        Sentry.captureRequestError(error, request, context),
        sendErrorAlert({
            source: context.routeType,
            method: request.method,
            path: request.path,
            routePath: context.routePath,
            error,
        }),
    ])
}
