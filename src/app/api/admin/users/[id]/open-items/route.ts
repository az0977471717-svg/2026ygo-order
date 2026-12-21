import { NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/core/current-user'
import { serverErrorMessage } from '@/lib/core/api-error'
import { memberOpenSales } from '@/lib/members/disable-member'

// 停用前的確認：這位會員還沒結案的東西（每盒排隊中、配到未結帳、未結清的退款 / 補繳）
// 停用時會退回還沒封存的盒子裡配到、還沒結帳的卡（lib/members/disable-member）
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
    try {
        const auth = await requireAdmin()
        if ('error' in auth) return auth.error
        const { id } = await params
        return NextResponse.json({ success: true, sales: await memberOpenSales(auth.user.shopId, id) })
    } catch (error: unknown) {
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}
