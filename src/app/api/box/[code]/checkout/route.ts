import { shopSaleWhere } from '@/lib/core/shop'
import { NextResponse } from 'next/server'
import { prisma } from '@/lib/core/prisma'
import { getCurrentUser } from '@/lib/core/current-user'
import { BoxConflict } from '@/lib/core/box-lock'
import { serverErrorMessage } from '@/lib/core/api-error'
import { checkoutInTx } from '@/lib/order/checkout'
import { playerRateLimit } from '@/lib/core/rate-limit'

// 玩家結帳：規則與寫入在 lib/order/checkout（店長代結帳共用）
// body: { expectedTotal: number }  玩家畫面上看到的「這次要付」的金額；與伺服器重新計算的不同時拒絕，避免照舊價格確認
export async function POST(request: Request, { params }: { params: Promise<{ code: string }> }) {
    try {
        const user = await getCurrentUser()
        if (!user) {
            return NextResponse.json({ success: false, error: '請先登入' }, { status: 401 })
        }
        const limited = await playerRateLimit(user)
        if (limited) return limited
        if (user.status !== 'APPROVED') {
            return NextResponse.json({ success: false, error: '帳號未通過審核，無法操作' }, { status: 403 })
        }

        const body = await request.json().catch(() => ({}))
        const expectedTotal = Number(body?.expectedTotal)
        if (!Number.isInteger(expectedTotal)) {
            return NextResponse.json({ success: false, error: '缺少確認金額' }, { status: 400 })
        }

        const { code } = await params
        // box：這盒的販售（目前一盒一次販售）；box.id = 販售 id、box.boxId = 卡盒 id
        const box = await prisma.sale.findFirst({ where: await shopSaleWhere(code) })
        if (!box) {
            return NextResponse.json({ success: false, error: '找不到此卡盒' }, { status: 404 })
        }
        if (!box.allocatedAt) {
            return NextResponse.json({ success: false, error: '尚未公布配卡結果，還不能結帳' }, { status: 409 })
        }
        // 價格定版後才能結帳，避免有人用改價前、有人用改價後的價格結帳
        if (!box.pricesLockedAt) {
            return NextResponse.json({ success: false, error: '店長還沒定版價格，定版後才能結帳' }, { status: 409 })
        }

        const result = await prisma.$transaction((tx) => checkoutInTx(tx, box, user.id, user.id, expectedTotal))

        if ('error' in result) {
            return NextResponse.json(
                { success: false, error: result.error, code: result.code },
                { status: result.status }
            )
        }
        return NextResponse.json({
            success: true,
            message: result.supplement
                ? result.total === 0
                    ? `補結帳完成：${result.qty} 張現貨，金額 $0，不用另外付款。`
                    : `補結帳完成：${result.qty} 張現貨，金額 $${result.total.toLocaleString('zh-TW')}，付款後由店長確認。`
                : `結帳完成，金額 $${result.total.toLocaleString('zh-TW')}，付款後由店長確認收款。`,
        })
    } catch (error) {
        if (error instanceof BoxConflict) {
            return NextResponse.json({ success: false, error: error.message }, { status: error.status })
        }
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}
