import 'server-only'

import { NextResponse } from 'next/server'
import { prisma } from '@/lib/core/prisma'
import { isStaff } from '@/lib/core/roles'
import { PLAYER_WRITE_LIMIT, rateLimitKey, retryAfterSeconds } from '@/lib/core/rate-limit-rules'

// 群友改資料的速率限制（下單、取消、結帳、退卡、整盒喊單等）
// - 以帳號計次，每分鐘 PLAYER_WRITE_LIMIT 次；只擋明顯異常的連續送出（寫壞的程式、一直重按），正常操作碰不到
// - 不用 IP：手機網路、店裡 Wi-Fi 常常很多人共用同一個 IP，會誤擋自己人
// - 管理員、助手不限（後台批次操作）
// - 只放在本來就會連資料庫的 API，不放在有快取的頁面（避免多叫醒 Neon、吃免費額度）
// - 計次失敗（例如資料庫忙）就放行，不因為這裡的錯誤讓群友不能下單
// - 超過時回 429；這是正常的拒絕，不送 Sentry、不發告警
// - 設環境變數 RATE_LIMIT=off 可整個關閉（例如負載測試要測純效能時）
export async function playerRateLimit(user: { id: string; role: string; status: string }): Promise<NextResponse | null> {
    if (process.env.RATE_LIMIT === 'off' || isStaff(user)) return null
    const now = new Date()
    let count: number
    try {
        const rows = await prisma.$queryRaw<{ count: number }[]>`
            INSERT INTO rate_limits (key, window_start, count)
            VALUES (${rateLimitKey('player-write', user.id)}, date_trunc('minute', now()), 1)
            ON CONFLICT (key) DO UPDATE SET
                count = CASE WHEN rate_limits.window_start = EXCLUDED.window_start THEN rate_limits.count + 1 ELSE 1 END,
                window_start = EXCLUDED.window_start
            RETURNING count`
        count = Number(rows[0]?.count ?? 0)
    } catch (e) {
        console.warn('rate limit check failed, allowing request', e)
        return null
    }
    if (count <= PLAYER_WRITE_LIMIT) return null
    return NextResponse.json(
        { success: false, rateLimited: true, error: '操作太頻繁，請稍等一下再試' },
        { status: 429, headers: { 'Retry-After': String(retryAfterSeconds(now)) } }
    )
}

// 每日排程用：清掉一小時前的計次（每分鐘重算，舊的沒有用）
export async function cleanupRateLimits(): Promise<number> {
    const r = await prisma.rateLimit.deleteMany({ where: { windowStart: { lt: new Date(Date.now() - 60 * 60 * 1000) } } })
    return r.count
}
