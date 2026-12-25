import { NextResponse } from 'next/server'
import { prisma } from '@/lib/core/prisma'
import { getCurrentShopId } from '@/lib/core/shop'
import { getCurrentUser } from '@/lib/core/current-user'
import { BoxConflict } from '@/lib/core/box-lock'
import { serverErrorMessage } from '@/lib/core/api-error'
import { shopCheckoutInTx } from '@/lib/shop/shop-checkout'
import { playerRateLimit } from '@/lib/core/rate-limit'

// 群友結帳一張群內現貨訂單：規則與寫入在 lib/shop/shop-checkout
// body: { orderId: number, expectedTotal: number }  畫面上看到的金額；跟伺服器重新計算的不同時拒絕
export async function POST(request: Request, { params }: { params: Promise<{ code: string }> }) {
    try {
        const user = await getCurrentUser()
        if (!user) return NextResponse.json({ success: false, error: '請先登入' }, { status: 401 })
        const limited = await playerRateLimit(user)
        if (limited) return limited
        if (user.status !== 'APPROVED') return NextResponse.json({ success: false, error: '帳號未通過審核，無法操作' }, { status: 403 })

        const body = await request.json().catch(() => ({}))
        const orderId = Number(body?.orderId)
        const expectedTotal = Number(body?.expectedTotal)
        if (!Number.isInteger(orderId) || !Number.isInteger(expectedTotal)) {
            return NextResponse.json({ success: false, error: '缺少必要參數或格式錯誤' }, { status: 400 })
        }

        const { code } = await params
        const sale = await prisma.sale.findFirst({ where: { kind: 'SHOP', box: { shopId: await getCurrentShopId(), code } }, select: { id: true, boxId: true } })
        if (!sale) return NextResponse.json({ success: false, error: '找不到此卡盒' }, { status: 404 })

        const result = await prisma.$transaction((tx) => shopCheckoutInTx(tx, sale, orderId, user.id, user.id, expectedTotal))
        if ('error' in result) {
            return NextResponse.json({ success: false, error: result.error, code: result.code }, { status: result.status })
        }
        return NextResponse.json({
            success: true,
            message:
                result.total === 0
                    ? `現貨第 ${result.round} 張訂單結帳完成：${result.qty} 張，金額 $0，不用另外付款。`
                    : `現貨第 ${result.round} 張訂單結帳完成：${result.qty} 張，金額 $${result.total.toLocaleString('zh-TW')}，付款後由店長確認收款。`,
        })
    } catch (error) {
        if (error instanceof BoxConflict) {
            return NextResponse.json({ success: false, error: error.message }, { status: error.status })
        }
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}
