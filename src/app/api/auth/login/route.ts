import { NextResponse } from 'next/server'
import { LOGIN_TARGET, safeReturnPath } from '@/lib/core/login-mode'

// 前端登入按鈕統一連到這裡，由伺服器依測試模式決定導向 LINE 登入或測試登入（保留站內導回目標 ?next=）
export async function GET(request: Request) {
    const next = safeReturnPath(new URL(request.url).searchParams.get('next'))
    const target = new URL(LOGIN_TARGET, request.url)
    if (next) target.searchParams.set('next', next)
    return NextResponse.redirect(target)
}
