import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireAdmin } from '@/lib/current-user'
import { lockBox } from '@/lib/box-lock'
import { returnedUsersBySku } from '@/lib/leftover'
import { serverErrorMessage } from '@/lib/api-error'

// 管理員審核退卡申請  body: { approve: boolean }
// - 核准：該卡改為 CANCELLED；若這張卡已配到，自動遞補給同品項下一位還沒配到的號碼牌（依號碼牌順序）
//         退過這張卡（同品項）的玩家不參與遞補（含這次退卡的本人，避免退了又補回給自己）；已結帳的玩家也不參與遞補
//         沒有其他人排隊時這張卡就成為剩卡（剩卡計算 lib/leftover 用同一套條件，退掉的卡不會卡在中間）
// - 駁回：清除申請，維持原狀
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
    try {
        const auth = await requireAdmin()
        if ('error' in auth) return auth.error

        const ticketId = Number((await params).id)
        const body = await request.json().catch(() => ({}))
        if (!Number.isInteger(ticketId) || typeof body?.approve !== 'boolean') {
            return NextResponse.json({ success: false, error: '參數錯誤' }, { status: 400 })
        }

        const ticket = await prisma.orderCardTicket.findUnique({
            where: { id: ticketId },
            include: { order: true },
        })
        if (!ticket || ticket.status !== 'ACTIVE' || !ticket.returnRequestedAt) {
            return NextResponse.json({ success: false, error: '找不到待審核的退卡申請' }, { status: 404 })
        }

        const boxId = ticket.order.boxId

        // 已結帳的帳單不能被退卡改動（正常流程不會發生：退卡審核中不能結帳、結帳後不能申請）
        if (body.approve && (ticket.order.checkedOutAt || ticket.unitPriceSnapshot !== null)) {
            return NextResponse.json({ success: false, error: '此玩家已結帳，無法核准退卡，請改為駁回' }, { status: 409 })
        }

        if (!body.approve) {
            await prisma.$transaction(async (tx) => {
                const updated = await tx.orderCardTicket.updateMany({
                    where: { id: ticketId, status: 'ACTIVE', returnRequestedAt: { not: null } },
                    data: { returnRequestedAt: null },
                })
                if (updated.count === 0) throw new Error('此申請已被處理，請重新整理')
                await tx.auditLog.create({
                    data: {
                        boxId,
                        actorUserId: auth.user.id,
                        targetUserId: ticket.order.userId,
                        actionType: 'TICKET_RETURN_REJECT',
                        skuId: ticket.skuId,
                        ticketIds: [ticketId],
                        beforeVal: { returnRequestedAt: ticket.returnRequestedAt },
                    },
                })
            })
            return NextResponse.json({ success: true, message: '已駁回退卡申請' })
        }

        const promoted = await prisma.$transaction(async (tx) => {
            // 鎖住卡盒：與結帳、重新公布配卡依序執行
            await lockBox(tx, boxId)
            // 條件更新：同時按兩次核准時，只有一次會成功；同時也重新確認玩家還沒結帳
            const updated = await tx.orderCardTicket.updateMany({
                where: {
                    id: ticketId,
                    status: 'ACTIVE',
                    returnRequestedAt: { not: null },
                    unitPriceSnapshot: null,
                    order: { checkedOutAt: null },
                },
                data: { status: 'CANCELLED', cancelledAt: new Date(), isAllocated: false, returnRequestedAt: null },
            })
            if (updated.count === 0) throw new Error('此申請已被處理，請重新整理')

            // 已配到的卡退回 → 遞補給同品項排最前面、還沒配到、還沒結帳、且沒退過這張卡的號碼牌
            let next: { id: number; ticketNo: number; order: { userId: string } } | null = null
            if (ticket.isAllocated) {
                const returned = (await returnedUsersBySku(tx, boxId, [ticket.skuId])).get(ticket.skuId) ?? new Set<string>()
                returned.add(ticket.order.userId)
                next = await tx.orderCardTicket.findFirst({
                    where: {
                        skuId: ticket.skuId,
                        status: 'ACTIVE',
                        isAllocated: false,
                        order: { boxId, checkedOutAt: null, userId: { notIn: [...returned] } },
                    },
                    orderBy: [{ ticketNo: 'asc' }, { id: 'asc' }],
                    select: { id: true, ticketNo: true, order: { select: { userId: true } } },
                })
                if (next) {
                    // 記下配到的時間：分卡分組連結產生後才遞補的卡，列在「後來加的」
                    await tx.orderCardTicket.update({ where: { id: next.id }, data: { isAllocated: true, allocatedAt: new Date() } })
                }
            }

            await tx.auditLog.create({
                data: {
                    boxId,
                    actorUserId: auth.user.id,
                    targetUserId: ticket.order.userId,
                    actionType: 'TICKET_RETURN_APPROVE',
                    skuId: ticket.skuId,
                    ticketIds: next ? [ticketId, next.id] : [ticketId],
                    beforeVal: { status: 'ACTIVE', isAllocated: ticket.isAllocated },
                    afterVal: {
                        status: 'CANCELLED',
                        promotedTicketId: next?.id ?? null,
                        promotedUserId: next?.order.userId ?? null,
                    },
                },
            })
            return next
        })

        let message = '已核准退卡'
        if (ticket.isAllocated) {
            message += promoted ? `，已遞補給號碼牌 #${promoted.ticketNo}` : '，沒有其他人排隊，這張成為剩卡'
        }
        return NextResponse.json({ success: true, message })
    } catch (error: any) {
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}
