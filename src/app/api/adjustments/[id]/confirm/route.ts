import { getCurrentShopId } from '@/lib/core/shop'
import { NextResponse } from 'next/server'
import { prisma } from '@/lib/core/prisma'
import { getCurrentUser } from '@/lib/core/current-user'
import { serverErrorMessage } from '@/lib/core/api-error'
import { PLAYER_CONFIRM_NOTE } from '@/lib/order/adjustments'
import { playerRateLimit } from '@/lib/core/rate-limit'

// 玩家確認已收到退款（只限自己的、退款、未結清）
// 屬於帳務確認，封存（結團）後也可以操作；停用的會員也可以（幫忙結案，不會拿到卡）
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
    try {
        const user = await getCurrentUser()
        if (!user) return NextResponse.json({ success: false, error: '請先登入' }, { status: 401 })
        const limited = await playerRateLimit(user)
        if (limited) return limited

        const id = Number((await params).id)
        if (!Number.isInteger(id)) return NextResponse.json({ success: false, error: '參數錯誤' }, { status: 400 })

        const adj = await prisma.orderAdjustment.findUnique({
            where: { id, order: { sale: { box: { shopId: user.shopId } } } },
            select: { amount: true, order: { select: { userId: true, saleId: true, sale: { select: { boxId: true } } } } },
        })
        if (!adj || adj.order.userId !== user.id) {
            return NextResponse.json({ success: false, error: '找不到此筆退款' }, { status: 404 })
        }
        if (adj.amount >= 0) {
            return NextResponse.json({ success: false, error: '這筆是補繳，由店長確認收款' }, { status: 409 })
        }

        // 結清與操作紀錄在同一個交易：不會結清了卻沒留下紀錄
        const shopId = await getCurrentShopId()
        const closed = await prisma.$transaction(async (tx) => {
            const updated = await tx.orderAdjustment.updateMany({
                where: { id, status: 'OPEN' },
                data: { status: 'CLOSED', closedAt: new Date(), closedBy: user.id, closeNote: PLAYER_CONFIRM_NOTE },
            })
            if (updated.count === 0) return false
            await tx.auditLog.create({
                data: {
                    shopId,
                    boxId: adj.order.sale.boxId,
                    saleId: adj.order.saleId,
                    actorUserId: user.id,
                    targetUserId: user.id,
                    actionType: 'ADJUSTMENT_CONFIRM',
                    afterVal: { id },
                },
            })
            return true
        })
        if (!closed) return NextResponse.json({ success: false, error: '這筆已經結清了' }, { status: 409 })
        return NextResponse.json({ success: true, message: '已確認收到退款' })
    } catch (error) {
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}
