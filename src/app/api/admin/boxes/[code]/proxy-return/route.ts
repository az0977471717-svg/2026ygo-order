import { shopSaleWhere } from '@/lib/core/shop'
import { NextResponse } from 'next/server'
import { prisma } from '@/lib/core/prisma'
import { requireStaff } from '@/lib/core/current-user'
import { lockBox } from '@/lib/core/box-lock'
import { adminReturn, ReturnConflict, returnTicketSelect } from '@/lib/returns/return-review'
import { cardName } from '@/lib/box/display-name'
import { serverErrorMessage } from '@/lib/core/api-error'
import { revalidateLobbyLeftovers } from '@/lib/order/lobby-leftovers'
import { partialReturnMessage, runReturnChunks } from '@/lib/returns/return-batch'

// 管理員代為退卡（退卡申請頁）：群友沒有自己申請（例如過了退卡申請期限，在 LINE 上告知、管理員同意）
// - GET ?user=<userId>：這位群友在這盒可以代退的卡（還沒結帳、沒有審核中的申請；配卡公布後只列配到的卡）
// - POST：body { ticketIds: number[], backfill: boolean, reason: string }
//   只限同一位群友；全部在同一筆交易，規則見 lib/returns/return-review adminReturn
//   backfill = false 時已配到的卡不遞補，直接成為剩卡
// 不受群友的退卡申請期限限制；封存的卡盒不能代退

const MAX_BATCH = 200
const MAX_REASON = 200

export async function GET(request: Request, { params }: { params: Promise<{ code: string }> }) {
    try {
        const auth = await requireStaff()
        if ('error' in auth) return auth.error

        const userId = new URL(request.url).searchParams.get('user') ?? ''
        if (!userId) return NextResponse.json({ success: false, error: '請選擇群友' }, { status: 400 })
        const { code } = await params
        const box = await prisma.sale.findFirst({ where: await shopSaleWhere(code), select: { id: true, boxId: true, allocatedAt: true } })
        if (!box) return NextResponse.json({ success: false, error: '找不到此卡盒' }, { status: 404 })

        const order = await prisma.order.findUnique({
            where: { saleId_userId_round: { saleId: box.id, userId, round: 1 } },
            select: {
                checkedOutAt: true,
                tickets: {
                    where: { status: 'ACTIVE' },
                    orderBy: [{ ticketNo: 'asc' }, { id: 'asc' }],
                    select: {
                        id: true,
                        skuId: true,
                        ticketNo: true,
                        isAllocated: true,
                        returnRequestedAt: true,
                        unitPriceSnapshot: true,
                        sku: { select: { rarity: true, card: { select: { cardNumber: true, name: true, nameZh: true } } } },
                    },
                },
            },
        })
        const all = order?.tickets ?? []
        const tickets = all.filter(
            (t) => t.unitPriceSnapshot === null && !t.returnRequestedAt && (!box.allocatedAt || t.isAllocated)
        )
        return NextResponse.json({
            success: true,
            checkedOut: !!order?.checkedOutAt,
            pendingCount: all.filter((t) => t.returnRequestedAt).length,
            tickets: tickets.map((t) => ({
                id: t.id,
                skuId: t.skuId,
                ticketNo: t.ticketNo,
                isAllocated: t.isAllocated,
                cardNumber: t.sku.card.cardNumber,
                name: cardName(t.sku.card),
                nameJp: t.sku.card.name,
                rarity: t.sku.rarity,
                label: `${t.sku.card.cardNumber} ${cardName(t.sku.card)}（${t.sku.rarity}）`,
            })),
        })
    } catch (error: unknown) {
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}

export async function POST(request: Request, { params }: { params: Promise<{ code: string }> }) {
    try {
        const auth = await requireStaff()
        if ('error' in auth) return auth.error

        const body = await request.json().catch(() => ({}))
        const ids = Array.isArray(body?.ticketIds) ? [...new Set(body.ticketIds.map(Number))] : []
        if (typeof body?.backfill !== 'boolean' || ids.length === 0 || ids.length > MAX_BATCH || !ids.every((id) => Number.isInteger(id))) {
            return NextResponse.json({ success: false, error: '參數錯誤' }, { status: 400 })
        }
        const backfill: boolean = body.backfill
        const reason = typeof body?.reason === 'string' ? body.reason.trim() : ''
        if (!reason) return NextResponse.json({ success: false, error: '請填寫原因（例如：11/4 LINE 告知，已同意）' }, { status: 400 })
        if (reason.length > MAX_REASON) return NextResponse.json({ success: false, error: `原因限 ${MAX_REASON} 字` }, { status: 400 })

        const { code } = await params
        const box = await prisma.sale.findFirst({ where: await shopSaleWhere(code), select: { id: true, boxId: true } })
        if (!box) return NextResponse.json({ success: false, error: '找不到此卡盒' }, { status: 404 })

        // 先檢查整批（不鎖）：都還有效、同一位群友；排好處理順序再分批
        const ordered = await prisma.orderCardTicket.findMany({
            where: { id: { in: ids as number[] }, status: 'ACTIVE', order: { saleId: box.id } },
            orderBy: [{ ticketNo: 'desc' }, { id: 'desc' }],
            select: { id: true, order: { select: { userId: true } } },
        })
        if (ordered.length !== ids.length) throw new ReturnConflict('有卡片狀態剛剛變了（可能已退或已取消），請重新整理')
        if (new Set(ordered.map((t) => t.order.userId)).size !== 1) throw new ReturnConflict('一次只能替一位群友退卡')

        // 每批一個交易（lib/returns/return-batch）：一次上百張不會因為超過交易時限整批失敗
        const { tally: result, error: batchError } = await runReturnChunks(ordered.map((t) => t.id), (part) => prisma.$transaction(
            async (tx) => {
                // 遞補 / 剩卡都會動到配卡：鎖住卡盒，與結帳、買剩卡、重新公布配卡依序執行
                const current = await lockBox(tx, box.id)
                if (!current) throw new ReturnConflict('找不到此卡盒')
                if (current.status === 'ARCHIVED') throw new ReturnConflict('這盒的單卡預購已結束，無法退卡')
                const tickets = await tx.orderCardTicket.findMany({
                    where: { id: { in: part }, status: 'ACTIVE', order: { saleId: box.id } },
                    orderBy: [{ ticketNo: 'desc' }, { id: 'desc' }],
                    select: returnTicketSelect,
                })
                if (tickets.length !== part.length) throw new ReturnConflict('有卡片狀態剛剛變了（可能已退或已取消），請重新整理')
                if (current.allocatedAt && tickets.some((t) => !t.isAllocated)) {
                    throw new ReturnConflict('有卡片沒有配到，不需要退，請重新整理')
                }

                let promoted = 0
                let leftover = 0
                let overfilled = 0
                for (const t of tickets) {
                    const r = await adminReturn(tx, t, { backfill, reason, actorUserId: auth.user.id })
                    if (t.isAllocated) {
                        if (r.promoted) promoted++
                        else if (r.overfilled) overfilled++
                        else leftover++
                    }
                }
                return { count: tickets.length, promoted, leftover, overfilled }
            },
            { timeout: 20000 }
        ))
        // 退掉的卡遞補或變成剩卡：大廳的剩卡數立刻更新（部分成功也要）
        if (result.count > 0) revalidateLobbyLeftovers()
        if (batchError) {
            if (result.count === 0) throw batchError
            const reason = batchError instanceof ReturnConflict ? batchError.message : serverErrorMessage(batchError)
            return NextResponse.json({ success: false, error: partialReturnMessage('代為退卡', result.count, ids.length, reason), partial: result.count }, { status: 409 })
        }

        let message = `已代為退卡 ${result.count} 張`
        if (result.promoted + result.leftover > 0) {
            message += `：遞補給其他號碼牌 ${result.promoted} 張、成為庫存 ${result.leftover} 張`
        }
        // 公布後調低過開出張數、配到的人比開出張數多：退掉的卡只補回缺口
        if (result.overfilled > 0) message += `${result.promoted + result.leftover > 0 ? '；' : '：'}填補超配缺口 ${result.overfilled} 張（開出張數比配到的人少，不遞補）`
        return NextResponse.json({ success: true, message })
    } catch (error: unknown) {
        if (error instanceof ReturnConflict) return NextResponse.json({ success: false, error: error.message }, { status: 409 })
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}
