import { NextResponse } from 'next/server'
import { requireStaff } from '@/lib/core/current-user'
import { serverErrorMessage } from '@/lib/core/api-error'
import { isAdmin } from '@/lib/core/roles'
import { retentionStatus } from '@/lib/audit/query'
import { listAdminBoxes } from '@/lib/box/admin-boxes'

// 後台首頁用的總覽：卡盒清單（只帶基本欄位與各盒待審核退卡數，見 lib/box/admin-boxes）、操作紀錄快被清除的提醒
// 待審核會員、放太久沒結帳、未結清的退款 / 補收在頁首分頁上（/api/admin/nav-counts）
// 詳細資料（需求明細、退卡清單、會員清單）由各功能頁自己載入
export async function GET() {
    try {
        const auth = await requireStaff()
        if ('error' in auth) return auth.error

        const shopId = auth.user.shopId
        const [boxes, retention] = await Promise.all([
            listAdminBoxes(shopId),
            // 一個月內會被定期清除的操作紀錄筆數（只有管理員，提醒先下載）
            isAdmin(auth.user) ? retentionStatus(shopId) : null,
        ])
        return NextResponse.json({ success: true, auditExpiring: retention?.expiringCount ?? 0, boxes })
    } catch (error: unknown) {
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}
