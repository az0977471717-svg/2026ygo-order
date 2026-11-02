import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { SESSION_COOKIE, createSessionValue, sessionCookieOptions } from '@/lib/session'

// 本機開發用：不經過 LINE，直接以測試管理員身分登入
// 正式環境（Vercel）一律回 404，不會被外人使用
export async function GET(request: Request) {
    if (process.env.NODE_ENV === 'production') {
        return NextResponse.json({ success: false, error: 'Not Found' }, { status: 404 })
    }

    const user = await prisma.user.upsert({
        where: { lineUserId: 'test_line_user_danny' },
        update: { role: 'ADMIN', status: 'APPROVED' },
        create: {
            lineUserId: 'test_line_user_danny',
            lineDisplayName: 'Danny (開發測試)',
            groupNickname: '三把火',
            role: 'ADMIN',
            status: 'APPROVED',
        },
    })

    const response = NextResponse.redirect(new URL('/', request.url))
    response.cookies.set(SESSION_COOKIE, createSessionValue(user.id), sessionCookieOptions)
    return response
}
