import { NextResponse } from 'next/server'
import { prisma } from '@/lib/core/prisma'
import { requireStaff } from '@/lib/core/current-user'
import { shopSaleWhere } from '@/lib/core/shop'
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

        // 這盒的販售（目前一盒一次販售）；box.id = 販售 id
        const sale = code
            ? await prisma.sale.findFirst({
                  where: await shopSaleWhere(code),
                  select: {
                      id: true,
                      status: true,
                      openAt: true,
                      closeAt: true,
                      allocatedAt: true,
                      leftoverClosedAt: true,
                      box: { select: { code: true, name: true } },
                  },
              })
            : null
        const box = sale && { ...sale, code: sale.box.code, name: sale.box.name }
        const [pendingMembers, openAdjustments, pendingReturns, stale] = await Promise.all([
            prisma.shopMember.count({ where: { shopId, status: 'PENDING' } }),
            prisma.orderAdjustment.count({ where: { status: 'OPEN', order: { sale: { box: { shopId } } } } }),
            box ? prisma.orderCardTicket.count({ where: pendingReturnWhere(box.id) }) : Promise.resolve(0),
            code ? Promise.resolve(null) : countStale(shopId),
        ])
        // box：頁首的卡盒標示用（名稱、狀態）；找不到時為 null
        const boxInfo = box && {
            code: box.code,
            name: box.name,
            status: box.status,
            openAt: box.openAt,
            closeAt: box.closeAt,
            allocatedAt: box.allocatedAt,
            leftoverClosedAt: box.leftoverClosedAt,
        }
        return NextResponse.json({ success: true, pendingMembers, openAdjustments, pendingReturns, stale, box: boxInfo })
    } catch (error: unknown) {
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}
