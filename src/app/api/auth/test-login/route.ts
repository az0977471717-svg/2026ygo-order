import { NextResponse } from 'next/server'
import { createHash, timingSafeEqual } from 'crypto'
import { upsertMemberOnLogin } from '@/lib/core/current-user'
import { SESSION_COOKIE, createSessionValue, sessionCookieOptions } from '@/lib/core/session'
import {
    TEST_LOGIN_ENABLED,
    TEST_LOGIN_MISCONFIGURED,
    TEST_LOGIN_PASSCODE,
    TEST_LOGIN_PASSCODE_REQUIRED,
    TEST_PASSCODE_MIN,
} from '@/lib/core/login-mode'
import { serverErrorMessage } from '@/lib/core/api-error'

// 測試登入（只在 TEST_LOGIN=true 的測試部署開放）
// body: { nickname, role: 'ADMIN' | 'PLAYER', status?: 'APPROVED' | 'PENDING', passcode? }
// - 同一個暱稱 + 身分就是同一個測試帳號，朋友各自用自己的暱稱，就能模擬多人
// - 群友可選「待審核」來測管理員審核流程；只在第一次建立帳號時套用，之後登入保留目前狀態（例如已被核准）
// - 通行碼：部署後一律必填（至少 TEST_PASSCODE_MIN 字，沒設或太短時整個停用）；本機開發有設才要（見 lib/core/login-mode）
// - 通行碼錯誤時延遲回應，拖慢一直猜的速度

const NICKNAME_MAX = 20
const WRONG_PASSCODE_DELAY_MS = 1500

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
    if (TEST_LOGIN_MISCONFIGURED) {
        return NextResponse.json(
            { success: false, error: `測試登入已停用：請在部署的環境變數設定 TEST_LOGIN_PASSCODE（至少 ${TEST_PASSCODE_MIN} 字）` },
            { status: 503 }
        )
    }
    try {
        const body = await request.json().catch(() => ({}))
        if (TEST_LOGIN_PASSCODE_REQUIRED && !passcodeMatches(String(body?.passcode ?? ''))) {
            await new Promise((r) => setTimeout(r, WRONG_PASSCODE_DELAY_MS))
            return NextResponse.json({ success: false, error: '通行碼錯誤' }, { status: 403 })
        }

        const nickname = typeof body?.nickname === 'string' ? body.nickname.trim() : ''
        if (!nickname || [...nickname].length > NICKNAME_MAX) {
            return NextResponse.json({ success: false, error: `請輸入暱稱（限 ${NICKNAME_MAX} 字）` }, { status: 400 })
        }
        const role = body?.role === 'ADMIN' ? 'ADMIN' : 'PLAYER'
        const initialStatus = role === 'PLAYER' && body?.status === 'PENDING' ? 'PENDING' : 'APPROVED'

        // 已存在：只確保身分正確，狀態保留（例如管理員已核准或停用）
        const user = await upsertMemberOnLogin(
            { lineUserId: `test_${role.toLowerCase()}_${nickname}`, lineDisplayName: `${nickname}（測試）`, updateDisplayName: false },
            { create: { groupNickname: nickname, status: initialStatus }, update: { role } },
        )

        const response = NextResponse.json({ success: true, user })
        response.cookies.set(SESSION_COOKIE, createSessionValue(user.id), sessionCookieOptions)
        return response
    } catch (error: any) {
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}
