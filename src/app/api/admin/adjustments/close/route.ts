import { getCurrentShopId } from '@/lib/core/shop'
import { NextResponse } from 'next/server'
import { prisma } from '@/lib/core/prisma'
import { requireStaff } from '@/lib/core/current-user'
import { isAdmin } from '@/lib/core/roles'
import { serverErrorMessage } from '@/lib/core/api-error'
import { UserFacingError } from '@/lib/core/user-facing-error'

// 管理員一次結清同一位玩家、同一盒的多筆調整  body: { ids: number[], note }
// - 只限同一筆訂單（同一盒 × 同一位玩家），而且全部是退款或全部是補收，避免混在一起算錯
// - 全部一起結清：其中有一筆已經被結清（例如玩家剛好自己按了已收到）就整批不動，請重新整理
class CloseConflict extends UserFacingError {}

export async function POST(request: Request) {
    try {
        const auth = await requireStaff()
        if ('error' in auth) return auth.error

        const body = await request.json().catch(() => ({}))
        const note = typeof body?.note === 'string' ? body.note.trim().slice(0, 200) : ''
        const ids = Array.isArray(body?.ids) ? [...new Set(body.ids.map(Number))] : []
        if (ids.length === 0 || ids.length > 200 || !ids.every((id) => Number.isInteger(id))) {
            return NextResponse.json({ success: false, error: '參數錯誤' }, { status: 400 })
        }

        const rows = await prisma.orderAdjustment.findMany({
            // 整盒預購的退款／補收只有管理員能處理（金額會透露專屬價）
            where: { id: { in: ids as number[] }, order: { sale: { box: { shopId: auth.user.shopId }, ...(isAdmin(auth.user) ? {} : { kind: { not: 'BOX_PREORDER' } }) } } },
            select: { id: true, amount: true, orderId: true, order: { select: { saleId: true, userId: true, sale: { select: { boxId: true } } } } },
        })
        if (rows.length !== ids.length) return NextResponse.json({ success: false, error: '有幾筆找不到，請重新整理' }, { status: 404 })
        if (new Set(rows.map((r) => r.orderId)).size !== 1) {
            return NextResponse.json({ success: false, error: '一次結清只限同一位玩家的同一盒' }, { status: 400 })
        }
        const refund = rows[0].amount < 0
        if (!rows.every((r) => r.amount < 0 === refund)) {
            return NextResponse.json({ success: false, error: '退款和補收不能一起結清，請分開處理' }, { status: 400 })
        }

        const { saleId, userId } = rows[0].order
        const boxId = rows[0].order.sale.boxId
        const closeNote = note || (refund ? '管理員標記已退款' : '管理員標記已收到補繳')
        await prisma.$transaction(async (tx) => {
            const updated = await tx.orderAdjustment.updateMany({
                where: { id: { in: ids as number[] }, status: 'OPEN' },
                data: { status: 'CLOSED', closedAt: new Date(), closedBy: auth.user.id, closeNote },
            })
            if (updated.count !== ids.length) throw new CloseConflict('有幾筆剛剛已經結清了，請重新整理後再試')
            const shopId = await getCurrentShopId()
            await tx.auditLog.createMany({
                data: rows.map((r) => ({
                    shopId,
                    boxId,
                    saleId,
                    actorUserId: auth.user.id,
                    targetUserId: userId,
                    actionType: 'ADJUSTMENT_CLOSE',
                    afterVal: { id: r.id, closeNote, batch: true },
                })),
            })
        })

        return NextResponse.json({ success: true, message: `已結清 ${ids.length} 筆` })
    } catch (error: unknown) {
        if (error instanceof CloseConflict) {
            return NextResponse.json({ success: false, error: error.message }, { status: 409 })
        }
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}
