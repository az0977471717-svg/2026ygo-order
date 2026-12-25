import { getCurrentShopId, shopSaleWhere } from '@/lib/core/shop'
import { NextResponse } from 'next/server'
import { prisma } from '@/lib/core/prisma'
import { getCurrentUser } from '@/lib/core/current-user'
import { lockBox } from '@/lib/core/box-lock'
import { returnRequestBlocker } from '@/lib/returns/return-request'
import { serverErrorMessage } from '@/lib/core/api-error'
import { UserFacingError } from '@/lib/core/user-facing-error'
import { playerRateLimit } from '@/lib/core/rate-limit'

// 玩家一次申請 / 撤回多張退卡（可以跨品項）  body: { ticketIds: number[] }
// - POST：送出申請，條件與單張申請相同（lib/returns/return-request）
// - DELETE：撤回尚未審核的申請
// - 全部在同一筆交易：其中有一張不符合（例如剛好結帳了、管理員剛審核完）就整批不動，回傳原因
// 封存後玩家只能結帳，不能申請或撤回

const MAX_BATCH = 200

class RequestConflict extends UserFacingError {}

async function prepare(request: Request, params: Promise<{ code: string }>) {
    const user = await getCurrentUser()
    if (!user) return { error: NextResponse.json({ success: false, error: '請先登入' }, { status: 401 }) }
    const limited = await playerRateLimit(user)
    if (limited) return { error: limited }
    if (user.status !== 'APPROVED') {
        return { error: NextResponse.json({ success: false, error: '帳號未通過審核，無法操作' }, { status: 403 }) }
    }
    const body = await request.json().catch(() => ({}))
    const ids = Array.isArray(body?.ticketIds) ? [...new Set(body.ticketIds.map(Number))] : []
    if (ids.length === 0 || ids.length > MAX_BATCH || !ids.every((id) => Number.isInteger(id))) {
        return { error: NextResponse.json({ success: false, error: '參數錯誤' }, { status: 400 }) }
    }
    const { code } = await params
    // box：這盒的販售（目前一盒一次販售）；box.id = 販售 id、box.boxId = 卡盒 id
    const box = await prisma.sale.findFirst({ where: await shopSaleWhere(code) })
    if (!box) return { error: NextResponse.json({ success: false, error: '找不到此卡盒' }, { status: 404 }) }
    if (box.status === 'ARCHIVED') {
        return { error: NextResponse.json({ success: false, error: '這盒的預購已結束，只能結帳；如需退卡請聯絡店長' }, { status: 409 }) }
    }
    return { user, box, ids: ids as number[] }
}

// 這次的明細必須都是自己在這個卡盒、還有效的
async function loadOwnTickets(tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0], ids: number[], userId: string, saleId: number) {
    const tickets = await tx.orderCardTicket.findMany({
        where: { id: { in: ids }, status: 'ACTIVE', order: { userId, saleId } },
        select: {
            id: true,
            skuId: true,
            createdAt: true,
            isAllocated: true,
            returnRequestedAt: true,
            unitPriceSnapshot: true,
            order: { select: { checkedOutAt: true } },
        },
    })
    if (tickets.length !== ids.length) throw new RequestConflict('有卡片狀態已變更（可能已取消或已退），請重新整理')
    return tickets
}

export async function POST(request: Request, { params }: { params: Promise<{ code: string }> }) {
    try {
        const p = await prepare(request, params)
        if ('error' in p) return p.error
        const { user, box, ids } = p

        const now = new Date()
        await prisma.$transaction(async (tx) => {
            // 鎖住卡盒：與結帳、公布配卡依序執行；條件以鎖住後讀到的最新狀態為準（例如剛好公布配卡、封存）
            const current = await lockBox(tx, box.id)
            if (!current) throw new RequestConflict('找不到此卡盒')
            if (current.status === 'ARCHIVED') throw new RequestConflict('這盒的預購已結束，只能結帳；如需退卡請聯絡店長')
            const tickets = await loadOwnTickets(tx, ids, user.id, box.id)
            for (const t of tickets) {
                const blocker = returnRequestBlocker(t, current)
                if (blocker) throw new RequestConflict(`${blocker}（請重新整理後再選）`)
            }
            // 條件更新：同時重新確認還沒結帳
            const updated = await tx.orderCardTicket.updateMany({
                where: { id: { in: ids }, status: 'ACTIVE', returnRequestedAt: null, unitPriceSnapshot: null, order: { checkedOutAt: null } },
                data: { returnRequestedAt: now },
            })
            if (updated.count !== ids.length) throw new RequestConflict('有卡片狀態已變更，請重新整理')
            const shopId = await getCurrentShopId()
            await tx.auditLog.createMany({
                data: tickets.map((t) => ({
                    shopId,
                    boxId: box.boxId,
                    saleId: box.id,
                    actorUserId: user.id,
                    targetUserId: user.id,
                    actionType: 'TICKET_RETURN_REQUEST',
                    skuId: t.skuId,
                    ticketIds: [t.id],
                    afterVal: { returnRequestedAt: now, isAllocated: t.isAllocated, batch: true },
                })),
            })
        })

        return NextResponse.json({ success: true, message: `已送出 ${ids.length} 張退卡申請，等待店長審核` })
    } catch (error: unknown) {
        if (error instanceof RequestConflict) return NextResponse.json({ success: false, error: error.message }, { status: 409 })
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}

export async function DELETE(request: Request, { params }: { params: Promise<{ code: string }> }) {
    try {
        const p = await prepare(request, params)
        if ('error' in p) return p.error
        const { user, box, ids } = p

        await prisma.$transaction(async (tx) => {
            const current = await lockBox(tx, box.id)
            if (!current || current.status === 'ARCHIVED') throw new RequestConflict('這盒已結束，無法撤回退卡申請')
            const tickets = await loadOwnTickets(tx, ids, user.id, box.id)
            if (tickets.some((t) => !t.returnRequestedAt)) throw new RequestConflict('有申請已經審核完成或撤回了，請重新整理')
            const updated = await tx.orderCardTicket.updateMany({
                where: { id: { in: ids }, status: 'ACTIVE', returnRequestedAt: { not: null } },
                data: { returnRequestedAt: null },
            })
            if (updated.count !== ids.length) throw new RequestConflict('有申請已經審核完成或撤回了，請重新整理')
            const shopId = await getCurrentShopId()
            await tx.auditLog.createMany({
                data: tickets.map((t) => ({
                    shopId,
                    boxId: box.boxId,
                    saleId: box.id,
                    actorUserId: user.id,
                    targetUserId: user.id,
                    actionType: 'TICKET_RETURN_WITHDRAW',
                    skuId: t.skuId,
                    ticketIds: [t.id],
                    beforeVal: { returnRequestedAt: t.returnRequestedAt, batch: true },
                })),
            })
        })

        return NextResponse.json({ success: true, message: `已撤回 ${ids.length} 張退卡申請` })
    } catch (error: unknown) {
        if (error instanceof RequestConflict) return NextResponse.json({ success: false, error: error.message }, { status: 409 })
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}
