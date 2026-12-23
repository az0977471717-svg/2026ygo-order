import { getCurrentShopId } from '@/lib/core/shop'
import { NextResponse } from 'next/server'
import { prisma } from '@/lib/core/prisma'
import { requireStaff } from '@/lib/core/current-user'
import { isAdmin } from '@/lib/core/roles'
import { serverErrorMessage } from '@/lib/core/api-error'

// 管理員結清一筆調整  body: { note }
// 退款：已退給玩家（玩家沒有自己按「已收到」時由管理員標記）；補收：已收到玩家補繳
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
    try {
        const auth = await requireStaff()
        if ('error' in auth) return auth.error

        const id = Number((await params).id)
        const body = await request.json().catch(() => ({}))
        const note = typeof body?.note === 'string' ? body.note.trim().slice(0, 200) : ''
        if (!Number.isInteger(id)) return NextResponse.json({ success: false, error: '參數錯誤' }, { status: 400 })

        const adj = await prisma.orderAdjustment.findUnique({
            // 整盒預購的退款／補收只有管理員能處理（金額會透露專屬價）
            where: { id, order: { sale: { box: { shopId: auth.user.shopId }, ...(isAdmin(auth.user) ? {} : { kind: { not: 'BOX_PREORDER' } }) } } },
            select: { id: true, amount: true, status: true, order: { select: { saleId: true, userId: true, sale: { select: { boxId: true } } } } },
        })
        if (!adj) return NextResponse.json({ success: false, error: '找不到此筆調整' }, { status: 404 })

        const closeNote = note || (adj.amount < 0 ? '管理員標記已退款' : '管理員標記已收到補繳')
        const updated = await prisma.orderAdjustment.updateMany({
            where: { id, status: 'OPEN' },
            data: { status: 'CLOSED', closedAt: new Date(), closedBy: auth.user.id, closeNote },
        })
        if (updated.count === 0) {
            return NextResponse.json({ success: false, error: '這筆已經結清了' }, { status: 409 })
        }
        await prisma.auditLog.create({
            data: {
                shopId: await getCurrentShopId(),
                boxId: adj.order.sale.boxId,
                saleId: adj.order.saleId,
                actorUserId: auth.user.id,
                targetUserId: adj.order.userId,
                actionType: 'ADJUSTMENT_CLOSE',
                afterVal: { id, closeNote },
            },
        })

        return NextResponse.json({ success: true })
    } catch (error) {
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}
