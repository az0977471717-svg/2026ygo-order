import { getCurrentShopId } from '@/lib/core/shop'
import { NextResponse } from 'next/server'
import { prisma } from '@/lib/core/prisma'
import { getCurrentUser } from '@/lib/core/current-user'
import { serverErrorMessage } from '@/lib/core/api-error'
import { PLAYER_CONFIRM_NOTE } from '@/lib/order/adjustments'

// 玩家確認已收到退款（只限自己的、退款、未結清）
// 屬於帳務確認，封存（結團）後也可以操作
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
    try {
        const user = await getCurrentUser()
        if (!user) return NextResponse.json({ success: false, error: '請先登入' }, { status: 401 })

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
            return NextResponse.json({ success: false, error: '這筆是補繳，由管理員確認收款' }, { status: 409 })
        }

        const updated = await prisma.orderAdjustment.updateMany({
            where: { id, status: 'OPEN' },
            data: { status: 'CLOSED', closedAt: new Date(), closedBy: user.id, closeNote: PLAYER_CONFIRM_NOTE },
        })
        if (updated.count === 0) return NextResponse.json({ success: false, error: '這筆已經結清了' }, { status: 409 })

        await prisma.auditLog.create({
            data: {
                shopId: await getCurrentShopId(),
                boxId: adj.order.sale.boxId,
                saleId: adj.order.saleId,
                actorUserId: user.id,
                targetUserId: user.id,
                actionType: 'ADJUSTMENT_CONFIRM',
                afterVal: { id },
            },
        })
        return NextResponse.json({ success: true, message: '已確認收到退款' })
    } catch (error: any) {
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}
