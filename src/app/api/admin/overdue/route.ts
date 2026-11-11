import { NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/core/current-user'
import { findStale } from '@/lib/order/overdue'
import { serverErrorMessage } from '@/lib/core/api-error'

// 財務頁「放太久沒處理」：定版超過 7 天還沒結帳的群友、開立超過 7 天還沒結清的退款 / 補收（lib/order/overdue）
export async function GET() {
    try {
        const auth = await requireAdmin()
        if ('error' in auth) return auth.error
        return NextResponse.json({ success: true, ...(await findStale(auth.user.shopId)) })
    } catch (error: unknown) {
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}
