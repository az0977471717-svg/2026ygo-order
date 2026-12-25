import { getCurrentShopId } from '@/lib/core/shop'
import { NextResponse } from 'next/server'
import { prisma } from '@/lib/core/prisma'
import { isStaff } from '@/lib/core/roles'
import { getCurrentUser } from '@/lib/core/current-user'
import { canPlayerCancelTicket } from '@/lib/box/box-status'
import { BoxConflict, lockBox } from '@/lib/core/box-lock'
import { serverErrorMessage } from '@/lib/core/api-error'
import { playerRateLimit } from '@/lib/core/rate-limit'

// 取消一張號碼牌（改為 CANCELLED，不刪資料，分配時只計算 ACTIVE 的號碼牌）
// - 玩家：只能取消自己的，限預購期間；加購期間只能取消加購的明細（截單前的預購明細要申請退卡）
// - 管理員：可取消任何人的，不受截單限制
// - 已分配的號碼牌一律不能取消
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
    try {
        const user = await getCurrentUser()
        if (!user) {
            return NextResponse.json({ success: false, error: '請先登入' }, { status: 401 })
        }
        const limited = await playerRateLimit(user)
        if (limited) return limited

        const { id } = await params
        const ticketId = Number(id)
        if (!Number.isInteger(ticketId)) {
            return NextResponse.json({ success: false, error: '號碼牌編號錯誤' }, { status: 400 })
        }

        const ticket = await prisma.orderCardTicket.findUnique({
            where: { id: ticketId, order: { sale: { box: { shopId: user.shopId } } } },
            include: { order: { include: { sale: true } } },
        })
        if (!ticket) {
            return NextResponse.json({ success: false, error: '找不到此號碼牌' }, { status: 404 })
        }

        // 管理員與助手可以在後台取消群友的明細（與代為退卡同屬日常工作）
        const isAdmin = isStaff(user)
        const isOwner = ticket.order.userId === user.id

        if (!isAdmin) {
            if (!isOwner) {
                return NextResponse.json({ success: false, error: '只能取消自己的號碼牌' }, { status: 403 })
            }
            if (user.status !== 'APPROVED') {
                return NextResponse.json({ success: false, error: '帳號未通過審核，無法操作' }, { status: 403 })
            }
            if (!canPlayerCancelTicket(ticket, ticket.order.sale)) {
                return NextResponse.json({ success: false, error: '已截單，如需取消請聯絡店長' }, { status: 409 })
            }
        }

        if (ticket.order.sale.status === 'ARCHIVED') {
            return NextResponse.json({ success: false, error: '這次販售已結束，無法取消號碼牌' }, { status: 409 })
        }
        if (ticket.status !== 'ACTIVE') {
            return NextResponse.json({ success: false, error: '此號碼牌已取消' }, { status: 409 })
        }
        if (ticket.isAllocated) {
            return NextResponse.json({ success: false, error: '此號碼牌已分配，無法取消' }, { status: 409 })
        }

        await prisma.$transaction(async (tx) => {
            // 鎖住販售後再重檢階段與封存狀態，避免在截單／公布配卡／封存瞬間競態取消
            const currentSale = await lockBox(tx, ticket.order.saleId)
            if (!currentSale) throw new BoxConflict('找不到此卡盒')
            if (currentSale.status === 'ARCHIVED') throw new BoxConflict('這次販售已結束，無法取消號碼牌')
            if (!isAdmin && !canPlayerCancelTicket(ticket, currentSale)) {
                throw new BoxConflict('已截單，如需取消請聯絡店長')
            }
            // 店長代為操作：取消別人的號碼牌，或員工在截單後取消自己的（一般群友截單後不能取消，要在管理員紀錄看得到）
            const byAdmin = isAdmin && (!isOwner || !canPlayerCancelTicket(ticket, currentSale))

            // 條件更新：同時送出兩次取消時，只有一次會成功
            const result = await tx.orderCardTicket.updateMany({
                where: { id: ticketId, status: 'ACTIVE', isAllocated: false },
                data: { status: 'CANCELLED', cancelledAt: new Date() },
            })
            if (result.count === 0) throw new BoxConflict('此號碼牌已取消或已分配')

            await tx.auditLog.create({
                data: {
                    shopId: await getCurrentShopId(),
                    boxId: ticket.order.sale.boxId,
                    saleId: ticket.order.saleId,
                    actorUserId: user.id,
                    targetUserId: ticket.order.userId,
                    actionType: 'TICKET_CANCEL',
                    skuId: ticket.skuId,
                    ticketIds: [ticketId],
                    beforeVal: { status: 'ACTIVE' },
                    afterVal: { status: 'CANCELLED', byAdmin },
                },
            })
        })

        return NextResponse.json({ success: true, message: `號碼牌 #${ticket.ticketNo} 的這張卡已取消` })
    } catch (error) {
        if (error instanceof BoxConflict) {
            return NextResponse.json({ success: false, error: error.message }, { status: error.status })
        }
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}
