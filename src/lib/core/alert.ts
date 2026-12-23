import 'server-only'

import { after } from 'next/server'
import { buildAlertContent, createRateLimiter, isDiscordWebhookUrl, type AlertInput } from './alert-format'

// 線上未預期錯誤即時通知（Discord Webhook）
// - 環境變數 ALERT_WEBHOOK_URL 未設定（或格式不符）時安靜略過，本機開發與朋友站零影響
// - 同一個錯誤 5 分鐘內只通知 1 次，避免資料庫短暫中斷時頻道被洗版
// - 3 秒逾時，失敗只記 console.error，絕不影響原本請求的回應

const COOLDOWN_MS = 5 * 60_000
const SEND_TIMEOUT_MS = 3_000

const limiter = createRateLimiter(COOLDOWN_MS)

function siteName(): string {
    const named = process.env.ALERT_SITE_NAME?.trim()
    if (named) return named
    if (process.env.VERCEL_PROJECT_PRODUCTION_URL) return process.env.VERCEL_PROJECT_PRODUCTION_URL
    return process.env.NODE_ENV === 'production' ? '正式站' : '本機開發'
}

export type ErrorAlertParams = Omit<AlertInput, 'siteName' | 'now'>

// 立即送出（給 instrumentation.ts 的 onRequestError 直接 await 使用）
export async function sendErrorAlert(params: ErrorAlertParams): Promise<void> {
    const rawUrl = process.env.ALERT_WEBHOOK_URL?.trim()
    if (!isDiscordWebhookUrl(rawUrl)) return

    const { content, fingerprint } = buildAlertContent({ ...params, siteName: siteName() })
    if (!limiter.allow(fingerprint)) return

    try {
        const res = await fetch(rawUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ content, allowed_mentions: { parse: [] } }),
            signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
        })
        if (!res.ok) {
            console.error('Discord 錯誤通知送出失敗', res.status)
        }
    } catch (e) {
        console.error('Discord 錯誤通知送出失敗', e)
    }
}

// 背景送出（給 API 的 serverErrorMessage 使用，不拖慢回應；在非請求情境下自動退回不阻塞呼叫）
export function scheduleErrorAlert(params: ErrorAlertParams): void {
    if (!isDiscordWebhookUrl(process.env.ALERT_WEBHOOK_URL?.trim())) return
    try {
        after(async () => {
            await sendErrorAlert(params)
        })
    } catch {
        // 單元測試或非請求上下文沒有 after() 時，背景送出並吞掉錯誤
        void sendErrorAlert(params)
    }
}
