import type { Instrumentation } from 'next'
import { sendErrorAlert } from '@/lib/core/alert'

// Next.js 伺服器端全域未捕捉錯誤掛鉤（涵蓋頁面 render 崩潰、未 catch 的 API 與 proxy 例外）
// - 若未設定 ALERT_WEBHOOK_URL 會直接略過，零額外消耗
// - 絕不查詢資料庫（不喚醒 Neon）
export const onRequestError: Instrumentation.onRequestError = async (error, request, context) => {
    await sendErrorAlert({
        source: context.routeType,
        method: request.method,
        path: request.path,
        routePath: context.routePath,
        error,
    })
}
