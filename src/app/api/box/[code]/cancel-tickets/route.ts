import { NextResponse } from 'next/server'
import { prisma } from '@/lib/core/prisma'
import { getCurrentShopId, shopSaleWhere } from '@/lib/core/shop'
import { getCurrentUser } from '@/lib/core/current-user'
import { canPlayerCancelTicket } from '@/lib/box/box-status'
import { BoxConflict, lockBox } from '@/lib/core/box-lock'
import { serverErrorMessage } from '@/lib/core/api-error'
import { playerRateLimit } from '@/lib/core/rate-limit'

// 群友一次取消多張未配卡的號碼牌（同一筆交易：全部成功或全部不動，避免弱網只取消一半）
const MAX_BATCH = 200

export async function POST(request: Request, { params }: { params: Promise<{ code: string }> }) {
    try {
        const user = await getCurrentUser()
        if (!user) return NextResponse.json({ success: false, error: '請先登入' }, { status: 401 })
        const limited = await playerRateLimit(user)
        if (limited) return limited
        if (user.status !== 'APPROVED') {
            return NextResponse.json({ success: false, error: '帳號未通過審核，無法操作' }, { status: 403 })
        }

        const body = await request.json().catch(() => ({}))
        const ids: number[] = Array.isArray(body?.ticketIds) ? [...new Set<number>(body.ticketIds.map(Number))] : []
        if (ids.length === 0 || ids.length > MAX_BATCH || !ids.every((id) => Number.isInteger(id))) {
            return NextResponse.json({ success: false, error: '參數錯誤' }, { status: 400 })
        }

        const { code } = await params
        const sale = await prisma.sale.findFirst({ where: await shopSaleWhere(code), select: { id: true, boxId: true } })
        if (!sale) return NextResponse.json({ success: false, error: '找不到此卡盒' }, { status: 404 })

        const shopId = await getCurrentShopId()
        await prisma.$transaction(async (tx) => {
            const currentSale = await lockBox(tx, sale.id)
            if (!currentSale) throw new BoxConflict('找不到此卡盒')
            if (currentSale.status === 'ARCHIVED') throw new BoxConflict('這次販售已結束，無法取消號碼牌')

            const tickets = await tx.orderCardTicket.findMany({
                where: { id: { in: ids }, order: { saleId: sale.id, userId: user.id } },
                select: { id: true, skuId: true, status: true, isAllocated: true, createdAt: true },
            })
            if (tickets.length !== ids.length) throw new BoxConflict('部分號碼牌不存在或不是您的')
            for (const t of tickets) {
                if (t.status !== 'ACTIVE') throw new BoxConflict('部分號碼牌已取消')
                if (t.isAllocated) throw new BoxConflict('部分號碼牌已分配，無法取消')
                if (!canPlayerCancelTicket(t, currentSale)) throw new BoxConflict('已截單，如需取消請聯絡店長')
            }

            const now = new Date()
            const updated = await tx.orderCardTicket.updateMany({
                where: { id: { in: ids }, status: 'ACTIVE', isAllocated: false },
                data: { status: 'CANCELLED', cancelledAt: now },
            })
            if (updated.count !== ids.length) throw new BoxConflict('部分號碼牌狀態已變更，請重新整理後再試')

            const bySku = new Map<number, number[]>()
            for (const t of tickets) {
                const list = bySku.get(t.skuId) ?? []
                list.push(t.id)
                bySku.set(t.skuId, list)
            }
            for (const [skuId, ticketIds] of bySku) {
                await tx.auditLog.create({
                    data: {
                        shopId,
                        boxId: sale.boxId,
                        saleId: sale.id,
                        actorUserId: user.id,
                        targetUserId: user.id,
                        actionType: 'TICKET_CANCEL',
                        skuId,
                        ticketIds,
                        beforeVal: { status: 'ACTIVE', count: ticketIds.length },
                        afterVal: { status: 'CANCELLED', count: ticketIds.length, byAdmin: false },
                    },
                })
            }
        })

        return NextResponse.json({ success: true, cancelled: ids.length, message: `已取消 ${ids.length} 張` })
    } catch (error: unknown) {
        if (error instanceof BoxConflict) {
            return NextResponse.json({ success: false, error: error.message }, { status: error.status })
        }
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}
