import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireAdmin } from '@/lib/current-user'
import { MAX_PRICE } from '@/lib/bill'
import { displayName } from '@/lib/display-name'
import { serverErrorMessage } from '@/lib/api-error'

// 調整帳（退款 / 補收）
// - GET ?status=OPEN|CLOSED&box=CODE：清單（預設 OPEN，最新在前，CLOSED 最多 200 筆）
// - POST：新增手動調整  body: { boxCode, userId, direction: 'REFUND' | 'CHARGE', amount（正整數）, reason }
//   REFUND = 退給玩家（我們欠玩家），CHARGE = 玩家要補繳（玩家欠我們）

export async function GET(request: Request) {
    try {
        const auth = await requireAdmin()
        if ('error' in auth) return auth.error

        const url = new URL(request.url)
        const status = url.searchParams.get('status') === 'CLOSED' ? 'CLOSED' : 'OPEN'
        const boxCode = url.searchParams.get('box')

        const rows = await prisma.orderAdjustment.findMany({
            where: { status, ...(boxCode ? { order: { box: { code: boxCode } } } : {}) },
            orderBy: { createdAt: 'desc' },
            take: status === 'CLOSED' ? 200 : undefined,
            select: {
                id: true,
                amount: true,
                reason: true,
                source: true,
                status: true,
                createdAt: true,
                closedAt: true,
                closeNote: true,
                order: {
                    select: {
                        userId: true,
                        box: { select: { code: true, name: true } },
                        user: { select: { groupNickname: true, lineDisplayName: true } },
                    },
                },
            },
        })

        return NextResponse.json({
            success: true,
            adjustments: rows.map(({ order, ...a }) => ({
                ...a,
                userId: order.userId,
                userName: displayName(order.user),
                boxCode: order.box.code,
                boxName: order.box.name,
            })),
        })
    } catch (error: any) {
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}

export async function POST(request: Request) {
    try {
        const auth = await requireAdmin()
        if ('error' in auth) return auth.error

        const body = await request.json().catch(() => ({}))
        const amount = Number(body?.amount)
        const reason = typeof body?.reason === 'string' ? body.reason.trim() : ''
        if (body?.direction !== 'REFUND' && body?.direction !== 'CHARGE') {
            return NextResponse.json({ success: false, error: '請選擇退款或補收' }, { status: 400 })
        }
        if (!Number.isInteger(amount) || amount <= 0 || amount > MAX_PRICE) {
            return NextResponse.json({ success: false, error: '金額需為正整數' }, { status: 400 })
        }
        if (!reason || reason.length > 200) {
            return NextResponse.json({ success: false, error: '請填寫原因（限 200 字），會顯示給玩家' }, { status: 400 })
        }

        const order = await prisma.order.findFirst({
            where: { box: { code: String(body?.boxCode ?? '') }, userId: String(body?.userId ?? '') },
            select: { id: true, boxId: true, userId: true },
        })
        if (!order) {
            return NextResponse.json({ success: false, error: '這位玩家在此卡盒沒有訂單' }, { status: 404 })
        }

        const signed = body.direction === 'REFUND' ? -amount : amount
        const created = await prisma.orderAdjustment.create({
            data: { orderId: order.id, amount: signed, reason, source: 'MANUAL', createdBy: auth.user.id },
            select: { id: true },
        })
        await prisma.auditLog.create({
            data: {
                boxId: order.boxId,
                actorUserId: auth.user.id,
                targetUserId: order.userId,
                actionType: 'ADJUSTMENT_CREATE',
                afterVal: { id: created.id, amount: signed, reason },
            },
        })

        return NextResponse.json({ success: true, message: '已新增調整' })
    } catch (error: any) {
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}
