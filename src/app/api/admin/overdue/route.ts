import { NextResponse } from 'next/server'
import { requireStaff } from '@/lib/core/current-user'
import { isAdmin } from '@/lib/core/roles'
import { findDisabledUnpaid, findStale } from '@/lib/order/overdue'
import { serverErrorMessage } from '@/lib/core/api-error'

// 財務頁「放太久沒處理」：定版超過 7 天還沒結帳的群友、開立超過 7 天還沒結清的退款 / 補收、停用會員未結帳（lib/order/overdue）
export async function GET() {
    try {
        const auth = await requireStaff()
        if ('error' in auth) return auth.error
        // 整盒預購的金額只給管理員（lib/order/overdue）
        const opts = { admin: isAdmin(auth.user) }
        const [stale, disabledUnpaid] = await Promise.all([findStale(auth.user.shopId, new Date(), opts), findDisabledUnpaid(auth.user.shopId, opts)])
        return NextResponse.json({ success: true, ...stale, disabledUnpaid })
    } catch (error: unknown) {
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}
