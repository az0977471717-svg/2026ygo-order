import { NextResponse } from 'next/server'
import { getSessionUserId } from '@/lib/core/session'
import { canBypassMaintenance, getMaintenance } from '@/lib/core/maintenance'
import { serverErrorMessage } from '@/lib/core/api-error'

// 維護狀態查詢（不需登入；proxy 不擋這支）
// 維護畫面顯示說明、已開著的頁面定期檢查、後台顯示「維護中」橫幅都用這支
// canBypass：目前登入者在維護期間能不能使用（已核准的管理員）
export async function GET() {
    try {
        const state = await getMaintenance()
        const canBypass = state.on ? await canBypassMaintenance(await getSessionUserId()) : false
        return NextResponse.json(
            { success: true, maintenance: state.on, message: state.message, since: state.since, canBypass },
            { headers: { 'Cache-Control': 'no-store' } }
        )
    } catch (error) {
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}
