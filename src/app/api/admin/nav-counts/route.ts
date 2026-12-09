import { NextResponse } from 'next/server'
import { prisma } from '@/lib/core/prisma'
import { requireStaff } from '@/lib/core/current-user'
import { loadAdminBox } from '@/lib/box/admin-boxes'
import { pendingReturnWhere } from '@/lib/returns/returns'
import { serverErrorMessage } from '@/lib/core/api-error'
import { countStale } from '@/lib/order/overdue'

// 後台頁首導覽的提醒數字（admin-nav）：待審核會員、未結清的退款 / 補收、放太久沒處理（財務分頁的 ⏰，只數筆數）；
// 帶 ?box=代號 時（卡盒功能頁，不顯示店的分頁）改回傳這盒待審核的退卡與卡盒基本資料（頁首的卡盒標示）
// 只做幾個 count，每頁載入都會查，不放其他資料
export async function GET(request: Request) {
    try {
        const auth = await requireStaff()
        if ('error' in auth) return auth.error
        const shopId = auth.user.shopId
        const code = new URL(request.url).searchParams.get('box')

        // 頁首的卡盒標示：卡盒與它所有販售（見 lib/box/admin-boxes）；退卡只有單卡預購會有
        const box = code ? await loadAdminBox(shopId, code) : null
        const preorder = box?.sales.find((s) => s.kind === 'PREORDER')
        const [pendingMembers, openAdjustments, pendingReturns, stale] = await Promise.all([
            prisma.shopMember.count({ where: { shopId, status: 'PENDING' } }),
            prisma.orderAdjustment.count({ where: { status: 'OPEN', order: { sale: { box: { shopId } } } } }),
            preorder ? prisma.orderCardTicket.count({ where: pendingReturnWhere(preorder.id) }) : Promise.resolve(0),
            code ? Promise.resolve(null) : countStale(shopId),
        ])
        return NextResponse.json({ success: true, pendingMembers, openAdjustments, pendingReturns, stale, box })
    } catch (error: unknown) {
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}
