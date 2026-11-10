import { NextResponse } from 'next/server'
import { TEST_LOGIN_ENABLED, TEST_LOGIN_PASSCODE } from '@/lib/core/login-mode'

// 讓前端知道目前是否為測試模式（決定登入按鈕文字），以及測試登入是否需要通行碼
export async function GET() {
    return NextResponse.json({
        success: true,
        testLogin: TEST_LOGIN_ENABLED,
        passcodeRequired: TEST_LOGIN_ENABLED && TEST_LOGIN_PASSCODE.length > 0,
    })
}
