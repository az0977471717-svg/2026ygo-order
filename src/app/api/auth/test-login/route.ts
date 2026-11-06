import { NextResponse } from 'next/server'
import { createHash, timingSafeEqual } from 'crypto'
import { prisma } from '@/lib/prisma'
import { SESSION_COOKIE, createSessionValue, sessionCookieOptions } from '@/lib/session'
import { TEST_LOGIN_ENABLED, TEST_LOGIN_PASSCODE } from '@/lib/login-mode'
import { serverErrorMessage } from '@/lib/api-error'

// 測試登入（只在 TEST_LOGIN=true 的測試部署開放）
// body: { nickname, role: 'ADMIN' | 'PLAYER', status?: 'APPROVED' | 'PENDING', passcode? }
// - 同一個暱稱 + 身分就是同一個測試帳號，朋友各自用自己的暱稱，就能模擬多人
// - 群友可選「待審核」來測管理員審核流程；只在第一次建立帳號時套用，之後登入保留目前狀態（例如已被核准）
// - 有設定 TEST_LOGIN_PASSCODE 時必須輸入正確通行碼

const NICKNAME_MAX = 20

// 以雜湊後的固定長度比對，避免用回應時間猜出通行碼
function passcodeMatches(input: string) {
    const a = createHash('sha256').update(input).digest()
    const b = createHash('sha256').update(TEST_LOGIN_PASSCODE).digest()
    return timingSafeEqual(a, b)
}

export async function POST(request: Request) {
    if (!TEST_LOGIN_ENABLED) {
        return NextResponse.json({ success: false, error: 'Not Found' }, { status: 404 })
    }
    try {
        const body = await request.json().catch(() => ({}))
        if (TEST_LOGIN_PASSCODE && !passcodeMatches(String(body?.passcode ?? ''))) {
            return NextResponse.json({ success: false, error: '通行碼錯誤' }, { status: 403 })
        }

        const nickname = typeof body?.nickname === 'string' ? body.nickname.trim() : ''
        if (!nickname || [...nickname].length > NICKNAME_MAX) {
            return NextResponse.json({ success: false, error: `請輸入暱稱（限 ${NICKNAME_MAX} 字）` }, { status: 400 })
        }
        const role = body?.role === 'ADMIN' ? 'ADMIN' : 'PLAYER'
        const initialStatus = role === 'PLAYER' && body?.status === 'PENDING' ? 'PENDING' : 'APPROVED'

        const user = await prisma.user.upsert({
            where: { lineUserId: `test_${role.toLowerCase()}_${nickname}` },
            // 已存在：只確保身分正確，狀態保留（例如管理員已核准或停用）
            update: { role },
            create: {
                lineUserId: `test_${role.toLowerCase()}_${nickname}`,
                lineDisplayName: `${nickname}（測試）`,
                groupNickname: nickname,
                role,
                status: initialStatus,
            },
            select: { id: true, role: true, status: true },
        })

        const response = NextResponse.json({ success: true, user })
        response.cookies.set(SESSION_COOKIE, createSessionValue(user.id), sessionCookieOptions)
        return response
    } catch (error: any) {
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}
