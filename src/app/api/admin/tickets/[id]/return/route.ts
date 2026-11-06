import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireAdmin } from '@/lib/current-user'
import { lockBox } from '@/lib/box-lock'
import { ReturnConflict, returnTicketSelect, reviewReturn } from '@/lib/return-review'
import { serverErrorMessage } from '@/lib/api-error'

// 管理員審核單張退卡申請  body: { approve: boolean }
// 規則見 lib/return-review（與依玩家批次審核 /api/admin/boxes/[code]/returns 共用）
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
    try {
        const auth = await requireAdmin()
        if ('error' in auth) return auth.error

        const ticketId = Number((await params).id)
        const body = await request.json().catch(() => ({}))
        if (!Number.isInteger(ticketId) || typeof body?.approve !== 'boolean') {
            return NextResponse.json({ success: false, error: '參數錯誤' }, { status: 400 })
        }
        const approve: boolean = body.approve

        const ticket = await prisma.orderCardTicket.findUnique({ where: { id: ticketId }, select: { ...returnTicketSelect, status: true } })
        if (!ticket || ticket.status !== 'ACTIVE' || !ticket.returnRequestedAt) {
            return NextResponse.json({ success: false, error: '找不到待審核的退卡申請' }, { status: 404 })
        }

        const { promoted } = await prisma.$transaction(async (tx) => {
            // 核准會遞補：鎖住卡盒，與結帳、重新公布配卡依序執行
            if (approve) await lockBox(tx, ticket.order.boxId)
            return reviewReturn(tx, ticket, approve, auth.user.id)
        })

        let message = approve ? '已核准退卡' : '已駁回退卡申請'
        if (approve && ticket.isAllocated) {
            message += promoted ? `，已遞補給號碼牌 #${promoted.ticketNo}` : '，沒有其他人排隊，這張成為剩卡'
        }
        return NextResponse.json({ success: true, message })
    } catch (error: unknown) {
        if (error instanceof ReturnConflict) {
            return NextResponse.json({ success: false, error: error.message }, { status: 409 })
        }
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}
