import { getCurrentShopId, shopBoxWhere, userNameSelect } from '@/lib/core/shop'
import { NextResponse } from 'next/server'
import { prisma } from '@/lib/core/prisma'
import { requireAdmin } from '@/lib/core/current-user'
import { lockBox } from '@/lib/core/box-lock'
import { pendingReturnWhere } from '@/lib/returns/returns'
import { ReturnConflict, returnTicketSelect, reviewReturn } from '@/lib/returns/return-review'
import { cardName, memberDisplayName } from '@/lib/box/display-name'
import { serverErrorMessage } from '@/lib/core/api-error'

// 卡盒的退卡申請
// - GET：待審核的申請（依申請時間先後），前端依玩家分組
// - POST：依玩家批次審核  body: { ticketIds: number[], approve: boolean }
//   只限同一位玩家；全部在同一筆交易依申請時間先後處理，規則與單張審核相同（lib/returns/return-review）
//   其中有一張剛好已被處理（玩家撤回、已結帳）就整批不動，請重新整理

const MAX_BATCH = 200

export async function GET(_request: Request, { params }: { params: Promise<{ code: string }> }) {
    try {
        const auth = await requireAdmin()
        if ('error' in auth) return auth.error

        const { code } = await params
        const box = await prisma.box.findUnique({
            where: await shopBoxWhere(code),
            select: { id: true, name: true, status: true, allocatedAt: true, leftoverClosedAt: true },
        })
        if (!box) {
            return NextResponse.json({ success: false, error: '找不到此卡盒' }, { status: 404 })
        }

        const tickets = await prisma.orderCardTicket.findMany({
            where: pendingReturnWhere(box.id),
            orderBy: { returnRequestedAt: 'asc' },
            select: {
                id: true,
                skuId: true,
                ticketNo: true,
                isAllocated: true,
                returnRequestedAt: true,
                sku: { select: { rarity: true, card: { select: { cardNumber: true, name: true, nameZh: true } } } },
                order: { select: { userId: true, user: { select: userNameSelect(await getCurrentShopId()) } } },
            },
        })

        return NextResponse.json({
            success: true,
            // 代為退卡用：已公布配卡才有遞補 / 剩卡的選擇；群內剩卡加購關閉時，轉成的剩卡只會出現在露天導出
            box: {
                name: box.name,
                archived: box.status === 'ARCHIVED',
                published: !!box.allocatedAt,
                leftoverClosed: !!box.leftoverClosedAt,
            },
            requests: tickets.map((t) => ({
                id: t.id,
                skuId: t.skuId,
                ticketNo: t.ticketNo,
                isAllocated: t.isAllocated,
                requestedAt: t.returnRequestedAt,
                userId: t.order.userId,
                userName: memberDisplayName(t.order.user),
                cardNumber: t.sku.card.cardNumber,
                label: `${t.sku.card.cardNumber} ${cardName(t.sku.card)}（${t.sku.rarity}）`,
            })),
        })
    } catch (error: unknown) {
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}

export async function POST(request: Request, { params }: { params: Promise<{ code: string }> }) {
    try {
        const auth = await requireAdmin()
        if ('error' in auth) return auth.error

        const body = await request.json().catch(() => ({}))
        const ids = Array.isArray(body?.ticketIds) ? [...new Set(body.ticketIds.map(Number))] : []
        if (typeof body?.approve !== 'boolean' || ids.length === 0 || ids.length > MAX_BATCH || !ids.every((id) => Number.isInteger(id))) {
            return NextResponse.json({ success: false, error: '參數錯誤' }, { status: 400 })
        }
        const approve: boolean = body.approve

        const { code } = await params
        const box = await prisma.box.findUnique({ where: await shopBoxWhere(code), select: { id: true } })
        if (!box) return NextResponse.json({ success: false, error: '找不到此卡盒' }, { status: 404 })

        const result = await prisma.$transaction(
            async (tx) => {
                // 核准會遞補：鎖住卡盒，與結帳、重新公布配卡依序執行
                if (approve) await lockBox(tx, box.id)
                const tickets = await tx.orderCardTicket.findMany({
                    where: { id: { in: ids as number[] }, ...pendingReturnWhere(box.id) },
                    orderBy: [{ returnRequestedAt: 'asc' }, { id: 'asc' }],
                    select: returnTicketSelect,
                })
                if (tickets.length !== ids.length) throw new ReturnConflict('有申請剛剛已被處理（可能玩家撤回了），請重新整理')
                if (new Set(tickets.map((t) => t.order.userId)).size !== 1) throw new ReturnConflict('一次審核只限同一位玩家')

                let promoted = 0
                let leftover = 0
                for (const t of tickets) {
                    const r = await reviewReturn(tx, t, approve, auth.user.id)
                    if (approve && t.isAllocated) {
                        if (r.promoted) promoted++
                        else leftover++
                    }
                }
                return { count: tickets.length, promoted, leftover }
            },
            { timeout: 20000 }
        )

        let message = approve ? `已核准 ${result.count} 張退卡` : `已駁回 ${result.count} 張退卡申請`
        if (approve && result.promoted + result.leftover > 0) {
            message += `：遞補給其他號碼牌 ${result.promoted} 張、成為剩卡 ${result.leftover} 張`
        }
        return NextResponse.json({ success: true, message })
    } catch (error: unknown) {
        if (error instanceof ReturnConflict) {
            return NextResponse.json({ success: false, error: error.message }, { status: 409 })
        }
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}
