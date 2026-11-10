import { randomBytes } from 'crypto'
import { NextResponse } from 'next/server'
import { LINE_STATE_COOKIE } from '@/lib/core/session'
import { TEST_LOGIN_ENABLED } from '@/lib/core/login-mode'

// 第 1 步：把玩家導向 LINE 授權頁
export async function GET(request: Request) {
    // 測試模式停用 LINE 登入
    if (TEST_LOGIN_ENABLED) {
        return NextResponse.json({ success: false, error: 'Not Found' }, { status: 404 })
    }

    const channelId = process.env.LINE_CHANNEL_ID
    if (!channelId) {
        return NextResponse.json({ success: false, error: '環境變數 LINE_CHANNEL_ID 未設定' }, { status: 500 })
    }

    // state 是一次性亂數，回呼時比對，防止別人偽造登入請求（CSRF）
    const state = randomBytes(16).toString('hex')
    const redirectUri = new URL('/api/auth/line/callback', request.url).toString()

    const authorizeUrl = new URL('https://access.line.me/oauth2/v2.1/authorize')
    authorizeUrl.searchParams.set('response_type', 'code')
    authorizeUrl.searchParams.set('client_id', channelId)
    authorizeUrl.searchParams.set('redirect_uri', redirectUri)
    authorizeUrl.searchParams.set('state', state)
    authorizeUrl.searchParams.set('scope', 'profile openid')

    const response = NextResponse.redirect(authorizeUrl)
    response.cookies.set(LINE_STATE_COOKIE, state, {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'lax',
        path: '/',
        maxAge: 10 * 60,
    })
    return response
}
