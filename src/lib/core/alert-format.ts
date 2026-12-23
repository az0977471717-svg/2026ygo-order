// 線上錯誤告警（Discord Webhook）的純函式：格式整理、敏感資訊遮罩、網址驗證、節流
// 抽成純函式方便單元測試，不依賴 Node 專屬模組或 Prisma（Node / Edge runtime 皆可用）

export type AlertInput = {
    siteName: string
    source: string // 例：API / render / route / action / proxy / cron
    error: unknown
    code?: string | null
    method?: string | null
    path?: string | null
    routePath?: string | null
    now?: Date
}

export type ErrorSummary = {
    name: string
    code: string | null
    digest: string | null
    message: string
    fingerprint: string
}

const MAX_MESSAGE_LEN = 300
const MAX_CONTENT_LEN = 1800

// 僅接受官方 Discord Webhook 網址（https://[ptb.|canary.]discord[app].com/api/webhooks/<id>/<token>）
const DISCORD_WEBHOOK_RE = /^https:\/\/(?:(?:ptb|canary)\.)?discord(?:app)?\.com\/api\/webhooks\/\d+\/[A-Za-z0-9_-]+$/

export function isDiscordWebhookUrl(url: string | null | undefined): url is string {
    return typeof url === 'string' && DISCORD_WEBHOOK_RE.test(url.trim())
}

// 拿掉 query string 與 hash，只保留路徑（避免 OAuth code、token 或搜尋參數外洩到通知）
export function stripQuery(raw: string | null | undefined): string | null {
    if (!raw) return null
    const cut = raw.split(/[?#]/, 1)[0]?.trim()
    return cut || null
}

// 遮罩可能出現在例外原文裡的連線字串帳密與常見授權標頭，並壓成單行截斷
export function sanitizeMessage(raw: string, maxLen = MAX_MESSAGE_LEN): string {
    const cleaned = raw
        // postgresql://user:pass@host → postgresql://***@host
        .replace(/([a-z][a-z0-9+.-]*:\/\/)([^@\s/]+)@/gi, '$1***@')
        // Bearer xxx → Bearer ***
        .replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]+/gi, '$1***')
        // 避免訊息內出現 @everyone / @here 觸發頻道全體標記
        .replace(/@(everyone|here)/gi, '@\u200b$1')
        .replace(/\s+/g, ' ')
        .trim()
    if (cleaned.length <= maxLen) return cleaned
    return `${cleaned.slice(0, maxLen - 1)}…`
}

// 整理錯誤摘要與去重指紋（fingerprint）
export function summarizeError(error: unknown, explicitCode?: string | null): ErrorSummary {
    const obj = typeof error === 'object' && error !== null ? (error as Record<string, unknown>) : null
    const name = error instanceof Error && error.name ? error.name : 'Error'
    const rawCode =
        explicitCode ??
        (typeof obj?.code === 'string' && obj.code ? obj.code : null) ??
        (typeof obj?.errorCode === 'string' && obj.errorCode ? obj.errorCode : null)
    const digest = typeof obj?.digest === 'string' && obj.digest ? obj.digest : null
    const rawMsg = error instanceof Error ? error.message : String(error)
    const message = sanitizeMessage(rawMsg || '（無錯誤訊息）')
    // 用「錯誤名稱 + 代碼 + 訊息前 80 字」當去重鍵，同一種故障不會因為細微差異洗版
    const fingerprint = `${name}|${rawCode ?? ''}|${message.slice(0, 80)}`
    return { name, code: rawCode, digest, message, fingerprint }
}

function taipeiTime(date: Date): string {
    // Linux 新版 Node ICU 的 zh-TW 在日期與時間間可能輸出窄空白（U+2009），統一轉成一般空白以跨平台一致
    return date
        .toLocaleString('zh-TW', {
            timeZone: 'Asia/Taipei',
            hour12: false,
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
        })
        .replace(/\s+/g, ' ')
}

// 組成 Discord 通知文字（不含任何個資，控制在 Discord 2000 字限制內）
export function buildAlertContent(input: AlertInput): { content: string; fingerprint: string } {
    const summary = summarizeError(input.error, input.code)
    const cleanPath = stripQuery(input.path)
    const location = [input.method?.toUpperCase(), cleanPath ?? input.routePath].filter(Boolean).join(' ')
    const lines = [
        `🚨 **【${input.siteName}】系統發生未預期錯誤**`,
        `時間：${taipeiTime(input.now ?? new Date())}`,
        `來源：${input.source}${location ? `（${location}）` : ''}`,
    ]
    if (summary.code) lines.push(`代碼：\`${summary.code}\``)
    if (summary.digest) lines.push(`Digest：\`${summary.digest}\``)
    lines.push(`類型：${summary.name}`)
    lines.push(`摘要：${summary.message}`)

    const joined = lines.join('\n')
    const content = joined.length <= MAX_CONTENT_LEN ? joined : `${joined.slice(0, MAX_CONTENT_LEN - 1)}…`
    return {
        content,
        fingerprint: `${input.source}|${input.routePath ?? cleanPath ?? ''}|${summary.fingerprint}`,
    }
}

// 記憶體節流器：同一個 fingerprint 在 cooldownMs 內只放行一次，避免資料庫短暫斷線時洗版
export function createRateLimiter(cooldownMs: number, maxKeys = 200) {
    const seen = new Map<string, number>()
    return {
        allow(key: string, now = Date.now()): boolean {
            const last = seen.get(key)
            if (last !== undefined && now - last < cooldownMs) return false
            // 超過上限先清過期鍵，仍超過則移除最舊一筆，避免長期運行記憶體無上限成長
            if (seen.size >= maxKeys && !seen.has(key)) {
                for (const [k, ts] of seen) {
                    if (now - ts >= cooldownMs) seen.delete(k)
                }
                if (seen.size >= maxKeys) {
                    const oldest = seen.keys().next().value
                    if (oldest !== undefined) seen.delete(oldest)
                }
            }
            seen.set(key, now)
            return true
        },
        size: () => seen.size,
    }
}
