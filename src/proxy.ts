import { NextResponse, type NextRequest } from 'next/server'
import { SESSION_COOKIE, verifySessionValue } from '@/lib/core/session'
import { canBypassMaintenance, getMaintenance } from '@/lib/core/maintenance'

// 系統維護模式：管理員在後台開啟後，只有已核准的管理員能使用
// - 頁面：網址不變，畫面換成「系統維護中」（/maintenance）
// - API：回 503「系統維護中」，下單、結帳、退卡等都送不出去
// - 不擋：登入（/api/auth/*、/test-login，管理員才登入得了）、維護狀態查詢、維護畫面本身、靜態檔案（見 config.matcher）
//   以及分卡分組連結（/pick/*、/api/pick/*）：開盒分卡時可能正開著維護，幫忙分卡的人要看得到
//   以及排程工作（/api/cron/*，Vercel Cron 呼叫，用 CRON_SECRET 驗證）
// - 已開著頁面的人：頁面在前景時定時檢查狀態（app/maintenance-watcher.tsx，間隔在 lib/core/timing），進入維護就重新整理
// - 讀不到維護狀態（例如資料庫暫時連不上）時放行，不因為這裡的錯誤讓整個網站打不開

const DEFAULT_MESSAGE = '系統維護中，請稍後再試'

export async function proxy(request: NextRequest) {
    let state
    try {
        state = await getMaintenance()
    } catch (e) {
        console.error('maintenance check failed', e)
        return NextResponse.next()
    }
    if (!state.on) return NextResponse.next()

    let userId: string | null = null
    try {
        userId = verifySessionValue(request.cookies.get(SESSION_COOKIE)?.value)
        if (await canBypassMaintenance(userId)) return NextResponse.next()
    } catch (e) {
        console.error('maintenance bypass check failed', e)
    }

    if (request.nextUrl.pathname.startsWith('/api/')) {
        return NextResponse.json(
            { success: false, maintenance: true, error: state.message ? `${DEFAULT_MESSAGE}：${state.message}` : DEFAULT_MESSAGE },
            { status: 503, headers: { 'Retry-After': '60' } }
        )
    }
    return NextResponse.rewrite(new URL('/maintenance', request.url))
}

export const config = {
    matcher: [
        '/((?!_next/static|_next/image|favicon\\.ico|maintenance|api/maintenance|api/auth|api/cron|test-login|pick/|api/pick/|.*\\.(?:png|jpg|jpeg|gif|svg|webp|ico|txt|xml)$).*)',
    ],
}
