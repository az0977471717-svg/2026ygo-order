import 'server-only'

import { createHmac, timingSafeEqual } from 'crypto'
import { cookies } from 'next/headers'

// 登入狀態存在一個簽章過的 cookie：「玩家 id.到期時間.簽章」
// 簽章用 SESSION_SECRET 產生，玩家無法自行竄改 cookie 冒充別人

export const SESSION_COOKIE = 'session'
export const LINE_STATE_COOKIE = 'line_oauth_state'
const SESSION_DAYS = 30

function getSecret() {
    const secret = process.env.SESSION_SECRET
    if (!secret || secret.length < 32) {
        throw new Error('環境變數 SESSION_SECRET 未設定或長度不足 32 字元')
    }
    return secret
}

function sign(payload: string) {
    return createHmac('sha256', getSecret()).update(payload).digest('base64url')
}

export function createSessionValue(userId: string) {
    const expiresAt = Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000
    const payload = `${userId}.${expiresAt}`
    return `${payload}.${sign(payload)}`
}

// 驗證 cookie，成功回傳玩家 id，失敗回傳 null
export function verifySessionValue(value: string | undefined): string | null {
    if (!value) return null
    const parts = value.split('.')
    if (parts.length !== 3) return null
    const [userId, expiresAt, signature] = parts

    const expected = Buffer.from(sign(`${userId}.${expiresAt}`))
    const actual = Buffer.from(signature)
    if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return null
    if (Date.now() > Number(expiresAt)) return null

    return userId
}

export const sessionCookieOptions = {
    httpOnly: true, // JavaScript 讀不到，防止 XSS 偷走登入狀態
    secure: process.env.NODE_ENV === 'production', // 正式環境只走 HTTPS
    sameSite: 'lax' as const, // 允許從 LINE 導回時帶上 cookie
    path: '/',
    maxAge: SESSION_DAYS * 24 * 60 * 60,
}

export async function getSessionUserId() {
    const cookieStore = await cookies()
    return verifySessionValue(cookieStore.get(SESSION_COOKIE)?.value)
}
