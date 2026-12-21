import { getCurrentShopId, shopSaleWhere, userNameSelect } from '@/lib/core/shop'
import { NextResponse } from 'next/server'
import { prisma } from '@/lib/core/prisma'
import { requireStaff } from '@/lib/core/current-user'
import { lockBox } from '@/lib/core/box-lock'
import { pendingReturnWhere } from '@/lib/returns/returns'
import { RETURN_ACTIONS } from '@/lib/order/leftover'
import { ReturnConflict, returnTicketSelect, reviewReturn } from '@/lib/returns/return-review'
import { cardName, memberDisplayName } from '@/lib/box/display-name'
import { serverErrorMessage } from '@/lib/core/api-error'
import { revalidateLobbyLeftovers } from '@/lib/order/lobby-leftovers'
import { partialReturnMessage, runReturnChunks } from '@/lib/returns/return-batch'

// 卡盒的退卡申請
// - GET：待審核的申請（依申請時間先後），前端依玩家分組；附上申請人的退卡紀錄（history）
// - POST：依玩家批次審核  body: { ticketIds: number[], approve: boolean }
//   只限同一位玩家；全部在同一筆交易依申請時間先後處理，規則與單張審核相同（lib/returns/return-review）
//   其中有一張剛好已被處理（玩家撤回、已結帳）就整批不動，請重新整理

const MAX_BATCH = 200

export async function GET(_request: Request, { params }: { params: Promise<{ code: string }> }) {
    try {
        const auth = await requireStaff()
        if ('error' in auth) return auth.error

        const { code } = await params
        // box：這盒的販售（目前一盒一次販售）
        const sale = await prisma.sale.findFirst({
            where: await shopSaleWhere(code),
            select: { id: true, status: true, allocatedAt: true, leftoverClosedAt: true, box: { select: { name: true } } },
        })
        if (!sale) {
            return NextResponse.json({ success: false, error: '找不到此卡盒' }, { status: 404 })
        }
        const box = { ...sale, name: sale.box.name }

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

        // 申請人的退卡紀錄，審核時判斷是不是常常配到又退（佔卡）：
        // - 這盒：目前配到幾張（含申請中）、之前已退回幾張配到的卡
        // - 其他卡盒：退回過幾張配到的卡、分布在幾盒
        // 只算「已配到才退」的（配卡前退只是少訂幾張）；退卡紀錄來自操作紀錄（核准退卡、代為退卡）
        const userIds = [...new Set(tickets.map((t) => t.order.userId))]
        const [orders, returnLogs] =
            userIds.length === 0
                ? [[], []]
                : await Promise.all([
                      prisma.order.findMany({
                          where: { saleId: box.id, userId: { in: userIds } },
                          select: { userId: true, _count: { select: { tickets: { where: { status: 'ACTIVE', isAllocated: true } } } } },
                      }),
                      prisma.auditLog.findMany({
                          where: {
                              shopId: await getCurrentShopId(),
                              actionType: { in: RETURN_ACTIONS },
                              targetUserId: { in: userIds },
                              beforeVal: { path: ['isAllocated'], equals: true },
                          },
                          select: { saleId: true, targetUserId: true },
                      }),
                  ])
        const history: Record<string, { allocated: number; returnedHere: number; returnedElsewhere: number; elsewhereBoxes: number }> = {}
        for (const id of userIds) {
            const logs = returnLogs.filter((l) => l.targetUserId === id)
            const elsewhere = logs.filter((l) => l.saleId !== box.id)
            history[id] = {
                allocated: orders.find((o) => o.userId === id)?._count.tickets ?? 0,
                returnedHere: logs.length - elsewhere.length,
                returnedElsewhere: elsewhere.length,
                elsewhereBoxes: new Set(elsewhere.map((l) => l.saleId)).size,
            }
        }

        return NextResponse.json({
            success: true,
            history,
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
        const auth = await requireStaff()
        if ('error' in auth) return auth.error

        const body = await request.json().catch(() => ({}))
        const ids = Array.isArray(body?.ticketIds) ? [...new Set(body.ticketIds.map(Number))] : []
        if (typeof body?.approve !== 'boolean' || ids.length === 0 || ids.length > MAX_BATCH || !ids.every((id) => Number.isInteger(id))) {
            return NextResponse.json({ success: false, error: '參數錯誤' }, { status: 400 })
        }
        const approve: boolean = body.approve

        const { code } = await params
        const box = await prisma.sale.findFirst({ where: await shopSaleWhere(code), select: { id: true, boxId: true } })
        if (!box) return NextResponse.json({ success: false, error: '找不到此卡盒' }, { status: 404 })

        // 先檢查整批（不鎖）：都還在申請中、同一位玩家；排好處理順序再分批
        const ordered = await prisma.orderCardTicket.findMany({
            where: { id: { in: ids as number[] }, ...pendingReturnWhere(box.id) },
            orderBy: [{ returnRequestedAt: 'asc' }, { id: 'asc' }],
            select: { id: true, order: { select: { userId: true } } },
        })
        if (ordered.length !== ids.length) throw new ReturnConflict('有申請剛剛已被處理（可能玩家撤回了），請重新整理')
        if (new Set(ordered.map((t) => t.order.userId)).size !== 1) throw new ReturnConflict('一次審核只限同一位玩家')

        // 每批一個交易（lib/returns/return-batch）：一次上百張不會因為超過交易時限整批失敗
        const { tally: result, error: batchError } = await runReturnChunks(ordered.map((t) => t.id), (part) => prisma.$transaction(
            async (tx) => {
                // 核准會遞補：鎖住卡盒，與結帳、重新公布配卡依序執行
                if (approve) await lockBox(tx, box.id)
                const tickets = await tx.orderCardTicket.findMany({
                    where: { id: { in: part }, ...pendingReturnWhere(box.id) },
                    orderBy: [{ returnRequestedAt: 'asc' }, { id: 'asc' }],
                    select: returnTicketSelect,
                })
                if (tickets.length !== part.length) throw new ReturnConflict('有申請剛剛已被處理（可能玩家撤回了），請重新整理')

                let promoted = 0
                let leftover = 0
                let overfilled = 0
                for (const t of tickets) {
                    const r = await reviewReturn(tx, t, approve, auth.user.id)
                    if (approve && t.isAllocated) {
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
            return NextResponse.json(
                { success: false, error: partialReturnMessage(approve ? '核准' : '駁回', result.count, ids.length, reason), partial: result.count },
                { status: 409 }
            )
        }

        let message = approve ? `已核准 ${result.count} 張退卡` : `已駁回 ${result.count} 張退卡申請`
        if (approve && result.promoted + result.leftover > 0) {
            message += `：遞補給其他號碼牌 ${result.promoted} 張、成為剩卡 ${result.leftover} 張`
        }
        // 公布後調低過開出張數、配到的人比開出張數多：退掉的卡只補回缺口
        if (result.overfilled > 0) message += `${result.promoted + result.leftover > 0 ? '；' : '：'}填補超配缺口 ${result.overfilled} 張（開出張數比配到的人少，不遞補）`
        return NextResponse.json({ success: true, message })
    } catch (error: unknown) {
        if (error instanceof ReturnConflict) {
            return NextResponse.json({ success: false, error: error.message }, { status: 409 })
        }
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}
