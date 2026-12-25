import 'server-only'

import { cookies } from 'next/headers'
import { SESSION_DAYS, parseSessionValue, type SessionValue } from '@/lib/core/session-value'

// 登入狀態存在一個簽章過的 cookie（格式與登入版本見 session-value.ts）

export { createSessionValue, parseSessionValue, sessionVersionMatches, type SessionValue } from '@/lib/core/session-value'

export const SESSION_COOKIE = 'session'
export const LINE_STATE_COOKIE = 'line_oauth_state'

export const sessionCookieOptions = {
    httpOnly: true, // JavaScript 讀不到，防止 XSS 偷走登入狀態
    secure: process.env.NODE_ENV === 'production', // 正式環境只走 HTTPS
    sameSite: 'lax' as const, // 允許從 LINE 導回時帶上 cookie
    path: '/',
    maxAge: SESSION_DAYS * 24 * 60 * 60,
}

// 只驗簽章與到期；登入版本要跟資料庫比對（getCurrentUser、canBypassMaintenance 會做）
export async function getSession(): Promise<SessionValue | null> {
    const cookieStore = await cookies()
    return parseSessionValue(cookieStore.get(SESSION_COOKIE)?.value)
}
