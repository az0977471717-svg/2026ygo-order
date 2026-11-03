import { NextResponse } from 'next/server'
import { TEST_LOGIN_ENABLED } from '@/lib/login-mode'

// 讓前端知道目前是否為測試模式，用來決定登入按鈕的文字
export async function GET() {
    return NextResponse.json({ success: true, testLogin: TEST_LOGIN_ENABLED })
}
