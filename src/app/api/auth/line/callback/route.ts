import { NextResponse } from 'next/server'
import { cookies } from 'next/headers'
import { prisma } from '@/lib/prisma'
import { isConfiguredAdmin } from '@/lib/current-user'
import { LINE_STATE_COOKIE, SESSION_COOKIE, createSessionValue, sessionCookieOptions } from '@/lib/session'
import { TEST_LOGIN_ENABLED } from '@/lib/login-mode'

// 第 2 步：LINE 授權完成後導回這裡，用 code 換取玩家的 LINE 資料
export async function GET(request: Request) {
    // 測試模式停用 LINE 登入
    if (TEST_LOGIN_ENABLED) {
        return NextResponse.json({ success: false, error: 'Not Found' }, { status: 404 })
    }

    const url = new URL(request.url)
    const code = url.searchParams.get('code')
    const state = url.searchParams.get('state')
    const savedState = (await cookies()).get(LINE_STATE_COOKIE)?.value

    const fail = (reason: string) => NextResponse.redirect(new URL(`/?loginError=${encodeURIComponent(reason)}`, request.url))

    // 玩家在 LINE 頁面按了取消
    if (url.searchParams.get('error')) return fail('已取消 LINE 登入')
    if (!code || !state || state !== savedState) return fail('登入驗證失敗，請重新登入')

    try {
        // 1. 用 code 向 LINE 換 access token
        const tokenRes = await fetch('https://api.line.me/oauth2/v2.1/token', {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({
                grant_type: 'authorization_code',
                code,
                redirect_uri: new URL('/api/auth/line/callback', request.url).toString(),
                client_id: process.env.LINE_CHANNEL_ID ?? '',
                client_secret: process.env.LINE_CHANNEL_SECRET ?? '',
            }),
        })
        if (!tokenRes.ok) {
            console.error('LINE token error', await tokenRes.text())
            return fail('LINE 登入失敗，請稍後再試')
        }
        const { access_token } = await tokenRes.json()

        // 2. 用 access token 取得玩家的 LINE userId 與顯示名稱
        const profileRes = await fetch('https://api.line.me/v2/profile', {
            headers: { Authorization: `Bearer ${access_token}` },
        })
        if (!profileRes.ok) {
            console.error('LINE profile error', await profileRes.text())
            return fail('無法取得 LINE 個人資料')
        }
        const profile: { userId: string; displayName: string } = await profileRes.json()

        // 3. 建立或更新玩家；新玩家預設 PENDING，需管理員核准後才能下單
        //    ADMIN_LINE_USER_IDS 中的帳號自動成為已核准的管理員
        const adminFields = isConfiguredAdmin(profile.userId) ? { role: 'ADMIN', status: 'APPROVED' } : {}
        const user = await prisma.user.upsert({
            where: { lineUserId: profile.userId },
            update: { lineDisplayName: profile.displayName, ...adminFields },
            create: { lineUserId: profile.userId, lineDisplayName: profile.displayName, ...adminFields },
        })

        // 4. 寫入登入 cookie，導回大廳
        const response = NextResponse.redirect(new URL('/', request.url))
        response.cookies.set(SESSION_COOKIE, createSessionValue(user.id), sessionCookieOptions)
        response.cookies.delete(LINE_STATE_COOKIE)
        return response
    } catch (error) {
        console.error(error)
        return fail('登入過程發生錯誤，請稍後再試')
    }
}
