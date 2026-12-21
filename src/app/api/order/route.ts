import { NextResponse } from 'next/server'
import { prisma } from '@/lib/core/prisma'
import { getCurrentUser } from '@/lib/core/current-user'
import { OrderConflict, parseOrderItems, placeOrder } from '@/lib/order/place-order'
import { serverErrorMessage } from '@/lib/core/api-error'
import { revalidateLobbyLeftovers } from '@/lib/order/lobby-leftovers'
import { parseSubmissionKey } from '@/lib/order/submission'

// 群友下單：預購、加購、剩卡加購（規則在 lib/order/place-order，與管理員代加剩卡共用）
export async function POST(request: Request) {
    try {
        const body = await request.json()
        // items 格式: [{ skuId: number, qty: number }]；submissionKey：冪等鍵，重送時沿用（lib/order/submission）
        const { boxId, items } = body

        // 1. 參數驗證
        const boxIdNum = Number(boxId)
        if (!Number.isInteger(boxIdNum)) {
            return NextResponse.json({ success: false, error: '缺少必要參數或格式錯誤' }, { status: 400 })
        }
        const parsed = parseOrderItems(items)
        if ('error' in parsed) return NextResponse.json({ success: false, error: parsed.error }, { status: 400 })
        const submissionKey = parseSubmissionKey(body.submissionKey)
        if (submissionKey === undefined) {
            return NextResponse.json({ success: false, error: '缺少必要參數或格式錯誤' }, { status: 400 })
        }

        // 2. 玩家身分由登入 cookie 決定，且必須是管理員核准過的群組成員
        const user = await getCurrentUser()
        if (!user) {
            return NextResponse.json({ success: false, error: '請先使用 LINE 登入' }, { status: 401 })
        }
        if (user.status !== 'APPROVED') {
            return NextResponse.json({ success: false, error: '帳號尚未通過店長審核，無法預購' }, { status: 403 })
        }

        // 3. 建立訂單與號碼牌（卡盒必須在可下單期間）
        // 前端送的是卡盒 id：對到這盒的單卡預購（一盒最多一次）；是不是這家店的卡盒由 placeOrder 檢查
        const sale = await prisma.sale.findFirst({ where: { boxId: boxIdNum, kind: 'PREORDER' }, select: { id: true } })
        if (!sale) return NextResponse.json({ success: false, error: '找不到此卡盒' }, { status: 404 })
        const { phase, ticketNo, createdCount, afterCheckout } = await placeOrder({
            userId: user.id,
            saleId: sale.id,
            items: parsed.items,
            actorUserId: user.id,
            submissionKey,
        })

        // 剩卡加購：大廳的剩卡數立刻更新
        if (phase !== 'OPEN') revalidateLobbyLeftovers()
        const kind = phase === 'OPEN' ? '預購' : '剩卡加購'
        return NextResponse.json({
            success: true,
            message:
                `${kind}提交成功！號碼牌 #${ticketNo}，共 ${createdCount} 張卡。` +
                (afterCheckout ? '\n先前已結帳，新買的剩卡請到「我的訂單」按「補結帳」。' : ''),
        })
    } catch (error) {
        if (error instanceof OrderConflict) {
            return NextResponse.json({ success: false, error: error.message }, { status: error.status })
        }
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}
