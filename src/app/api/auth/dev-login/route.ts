import { NextResponse } from 'next/server'
import { upsertMemberOnLogin } from '@/lib/core/current-user'
import { SESSION_COOKIE, createSessionValue, sessionCookieOptions } from '@/lib/core/session'
import { TEST_LOGIN_ENABLED, TEST_LOGIN_PASSCODE } from '@/lib/core/login-mode'

// 本機開發用的快速登入：不經過 LINE，直接以測試管理員身分登入
// - 正式環境（Vercel）回 404；測試模式（TEST_LOGIN=true）才開放
// - 有設定測試通行碼時不能用這個捷徑（否則等於繞過通行碼），改導到測試登入頁
export async function GET(request: Request) {
    if (process.env.NODE_ENV === 'production' && !TEST_LOGIN_ENABLED) {
        return NextResponse.json({ success: false, error: 'Not Found' }, { status: 404 })
    }
    if (TEST_LOGIN_PASSCODE) {
        return NextResponse.redirect(new URL('/test-login', request.url))
    }

    const user = await upsertMemberOnLogin(
        { lineUserId: 'test_line_user_danny', lineDisplayName: 'Danny (開發測試)', updateDisplayName: false },
        { create: { groupNickname: '三把火' }, update: { role: 'ADMIN', status: 'APPROVED' } },
    )

    const response = NextResponse.redirect(new URL('/', request.url))
    response.cookies.set(SESSION_COOKIE, createSessionValue(user.id), sessionCookieOptions)
    return response
}
