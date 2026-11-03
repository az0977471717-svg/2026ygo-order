import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { getCurrentUser } from '@/lib/current-user'
import { isBoxOrderable } from '@/lib/box-status'

// 玩家截單後的退卡申請（需管理員核准才生效）
// - POST：送出申請；DELETE：撤回尚未審核的申請
// - 截單前不用申請，直接用取消（/api/tickets/[id]/cancel）
// - 配卡公布後，只有配到的卡才需要退
async function loadOwnTicket(params: Promise<{ id: string }>) {
    const user = await getCurrentUser()
    if (!user) return { error: NextResponse.json({ success: false, error: '請先登入' }, { status: 401 }) }
    if (user.status !== 'APPROVED') {
        return { error: NextResponse.json({ success: false, error: '帳號未通過審核，無法操作' }, { status: 403 }) }
    }

    const ticketId = Number((await params).id)
    if (!Number.isInteger(ticketId)) {
        return { error: NextResponse.json({ success: false, error: '明細編號錯誤' }, { status: 400 }) }
    }

    const ticket = await prisma.orderCardTicket.findUnique({
        where: { id: ticketId },
        include: { order: { include: { box: true } } },
    })
    if (!ticket || ticket.order.userId !== user.id) {
        return { error: NextResponse.json({ success: false, error: '找不到此預購明細' }, { status: 404 }) }
    }
    if (ticket.status !== 'ACTIVE') {
        return { error: NextResponse.json({ success: false, error: '此卡已取消或已退' }, { status: 409 }) }
    }
    return { user, ticket }
}

export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
    try {
        const result = await loadOwnTicket(params)
        if ('error' in result) return result.error
        const { user, ticket } = result
        const box = ticket.order.box

        if (isBoxOrderable(box)) {
            return NextResponse.json({ success: false, error: '尚未截單，請直接取消' }, { status: 409 })
        }
        if (box.allocatedAt && !ticket.isAllocated) {
            return NextResponse.json({ success: false, error: '這張卡沒有配到，不需要退' }, { status: 409 })
        }
        if (ticket.returnRequestedAt) {
            return NextResponse.json({ success: false, error: '已申請退卡，等待管理員審核中' }, { status: 409 })
        }

        const now = new Date()
        await prisma.$transaction(async (tx) => {
            const updated = await tx.orderCardTicket.updateMany({
                where: { id: ticket.id, status: 'ACTIVE', returnRequestedAt: null },
                data: { returnRequestedAt: now },
            })
            if (updated.count === 0) throw new Error('此卡狀態已變更，請重新整理')

            await tx.auditLog.create({
                data: {
                    boxId: box.id,
                    actorUserId: user.id,
                    targetUserId: user.id,
                    actionType: 'TICKET_RETURN_REQUEST',
                    skuId: ticket.skuId,
                    ticketIds: [ticket.id],
                    afterVal: { returnRequestedAt: now, isAllocated: ticket.isAllocated },
                },
            })
        })

        return NextResponse.json({ success: true, message: '已送出退卡申請，等待管理員審核' })
    } catch (error: any) {
        return NextResponse.json({ success: false, error: error.message }, { status: 500 })
    }
}

export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
    try {
        const result = await loadOwnTicket(params)
        if ('error' in result) return result.error
        const { user, ticket } = result

        await prisma.$transaction(async (tx) => {
            const updated = await tx.orderCardTicket.updateMany({
                where: { id: ticket.id, status: 'ACTIVE', returnRequestedAt: { not: null } },
                data: { returnRequestedAt: null },
            })
            if (updated.count === 0) throw new Error('沒有待審核的退卡申請')

            await tx.auditLog.create({
                data: {
                    boxId: ticket.order.boxId,
                    actorUserId: user.id,
                    targetUserId: user.id,
                    actionType: 'TICKET_RETURN_WITHDRAW',
                    skuId: ticket.skuId,
                    ticketIds: [ticket.id],
                    beforeVal: { returnRequestedAt: ticket.returnRequestedAt },
                },
            })
        })

        return NextResponse.json({ success: true, message: '已撤回退卡申請' })
    } catch (error: any) {
        return NextResponse.json({ success: false, error: error.message }, { status: 500 })
    }
}
