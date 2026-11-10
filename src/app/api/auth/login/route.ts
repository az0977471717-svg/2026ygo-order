import { NextResponse } from 'next/server'
import { LOGIN_TARGET } from '@/lib/core/login-mode'

// 前端登入按鈕統一連到這裡，由伺服器依測試模式決定導向 LINE 登入或測試登入
export async function GET(request: Request) {
    return NextResponse.redirect(new URL(LOGIN_TARGET, request.url))
}
