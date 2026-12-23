// 排程存活回報（Healthchecks.io 或相容的 dead-man's switch 服務）
// - 環境變數沒設就安靜略過，本機開發與朋友站不受影響
// - ping 失敗只記 console.error，絕不影響排程本身執行結果

const PING_TIMEOUT_MS = 5_000

export type HealthcheckStatus = 'ok' | 'fail'

// 驗證並組成 ping 網址（僅允許 https://，不允許帶帳密）；不合法時回傳 null
export function buildHealthcheckPingUrl(rawUrl: string | null | undefined, status: HealthcheckStatus): string | null {
    const trimmed = rawUrl?.trim()
    if (!trimmed) return null
    let url: URL
    try {
        url = new URL(trimmed)
    } catch {
        return null
    }
    if (url.protocol !== 'https:' || url.username || url.password) return null
    const base = `${url.origin}${url.pathname.replace(/\/+$/, '')}`
    return status === 'fail' ? `${base}/fail` : base
}

export async function pingHealthcheck(
    rawUrl: string | null | undefined,
    status: HealthcheckStatus,
    fetchImpl: typeof fetch = fetch
): Promise<boolean> {
    const target = buildHealthcheckPingUrl(rawUrl, status)
    if (!target) return false
    try {
        const res = await fetchImpl(target, {
            method: 'GET',
            cache: 'no-store',
            signal: AbortSignal.timeout(PING_TIMEOUT_MS),
        })
        if (!res.ok) {
            console.error('排程存活回報失敗', status, res.status)
            return false
        }
        return true
    } catch (e) {
        console.error('排程存活回報失敗', status, e)
        return false
    }
}
