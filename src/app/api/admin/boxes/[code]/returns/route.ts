import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireAdmin } from '@/lib/current-user'
import { pendingReturnWhere } from '@/lib/returns'
import { cardName, displayName } from '@/lib/display-name'
import { serverErrorMessage } from '@/lib/api-error'

// 卡盒待審核的退卡申請（依申請時間先後）
export async function GET(_request: Request, { params }: { params: Promise<{ code: string }> }) {
    try {
        const auth = await requireAdmin()
        if ('error' in auth) return auth.error

        const { code } = await params
        const box = await prisma.box.findUnique({ where: { code }, select: { id: true, name: true } })
        if (!box) {
            return NextResponse.json({ success: false, error: '找不到此卡盒' }, { status: 404 })
        }

        const tickets = await prisma.orderCardTicket.findMany({
            where: pendingReturnWhere(box.id),
            orderBy: { returnRequestedAt: 'asc' },
            select: {
                id: true,
                ticketNo: true,
                isAllocated: true,
                returnRequestedAt: true,
                sku: { select: { rarity: true, card: { select: { cardNumber: true, name: true, nameZh: true } } } },
                order: { select: { user: { select: { groupNickname: true, lineDisplayName: true } } } },
            },
        })

        return NextResponse.json({
            success: true,
            box: { name: box.name },
            requests: tickets.map((t) => ({
                id: t.id,
                ticketNo: t.ticketNo,
                isAllocated: t.isAllocated,
                requestedAt: t.returnRequestedAt,
                userName: displayName(t.order.user),
                label: `${t.sku.card.cardNumber} ${cardName(t.sku.card)}（${t.sku.rarity}）`,
            })),
        })
    } catch (error: any) {
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}
