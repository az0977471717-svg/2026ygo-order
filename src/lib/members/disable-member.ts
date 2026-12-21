import 'server-only'

import { prisma } from '@/lib/core/prisma'
import { lockBox } from '@/lib/core/box-lock'
import { serverErrorMessage } from '@/lib/core/api-error'
import { adminReturn, ReturnConflict, returnTicketSelect, reviewReturn } from '@/lib/returns/return-review'
import { addTally, emptyTally, runReturnChunks, type ReturnTally } from '@/lib/returns/return-batch'
import { UNPAID_ALLOCATED } from '@/lib/members/disabled-where'
import { revalidateLobbyLeftovers } from '@/lib/order/lobby-leftovers'

// 停用會員時的未結案項目與退回配卡（規則見 lib/members/disabled-where）
// - 排隊中、還沒配到的號碼牌：不動（配卡與遞補會跳過停用者，重新核准後恢復）
// - 配到、還沒結帳的卡，盒子還沒封存：退回，遞補給排隊的人或成為剩卡；有退卡申請的直接核准
// - 已結帳的卡：交易已完成，不動
// - 已封存的盒子：卡無法重新分配，留著當壞帳（催結帳不算停用者，財務頁另外列出）

export const DISABLE_RETURN_REASON = '停用會員，退回還沒結帳的配卡'

export type MemberOpenSale = {
    saleId: number
    boxCode: string
    boxName: string
    archived: boolean
    waiting: number // 排隊中、還沒配到
    unpaid: number // 配到、還沒結帳
    openAdjustments: number // 還沒結清的退款 / 補繳
}

// 這位會員在這家店還沒結案的東西（每次販售一列，沒有任何未結案的不列）
export async function memberOpenSales(shopId: string, userId: string): Promise<MemberOpenSale[]> {
    const orders = await prisma.order.findMany({
        where: { userId, sale: { box: { shopId } } },
        orderBy: { saleId: 'asc' },
        select: {
            saleId: true,
            sale: { select: { status: true, box: { select: { code: true, name: true } } } },
            tickets: { where: { status: 'ACTIVE', unitPriceSnapshot: null }, select: { isAllocated: true } },
            _count: { select: { adjustments: { where: { status: 'OPEN' } } } },
        },
    })
    return orders
        .map((o) => ({
            saleId: o.saleId,
            boxCode: o.sale.box.code,
            boxName: o.sale.box.name,
            archived: o.sale.status === 'ARCHIVED',
            waiting: o.tickets.filter((t) => !t.isAllocated).length,
            unpaid: o.tickets.filter((t) => t.isAllocated).length,
            openAdjustments: o._count.adjustments,
        }))
        .filter((s) => s.waiting + s.unpaid + s.openAdjustments > 0)
}

export type DisableReturnResult = { tally: ReturnTally; failures: string[] }

// 退回這位會員在還沒封存的盒子裡配到、還沒結帳的卡（呼叫前已把會員改成停用，遞補不會再補給他）
// 每盒分批處理（lib/returns/return-batch）；某盒失敗不影響其他盒，失敗的盒子回報在 failures，可到退卡頁代為退卡
export async function returnUnpaidCards(shopId: string, userId: string, actorUserId: string): Promise<DisableReturnResult> {
    const tickets = await prisma.orderCardTicket.findMany({
        where: { ...UNPAID_ALLOCATED, order: { userId, sale: { box: { shopId }, status: { not: 'ARCHIVED' } } } },
        // 同一盒由大號碼牌往小退（同代為退卡）
        orderBy: [{ ticketNo: 'desc' }, { id: 'desc' }],
        select: { id: true, order: { select: { saleId: true, sale: { select: { box: { select: { code: true } } } } } } },
    })
    const bySale = new Map<number, { code: string; ids: number[] }>()
    for (const t of tickets) {
        const entry = bySale.get(t.order.saleId) ?? { code: t.order.sale.box.code, ids: [] }
        entry.ids.push(t.id)
        bySale.set(t.order.saleId, entry)
    }

    let tally = emptyTally()
    const failures: string[] = []
    for (const [saleId, { code, ids }] of bySale) {
        const { tally: part, error } = await runReturnChunks(ids, (chunk) =>
            prisma.$transaction(
                async (tx) => {
                    // 遞補 / 剩卡都會動到配卡：鎖住卡盒，與結帳、買剩卡、重新公布配卡依序執行
                    const current = await lockBox(tx, saleId)
                    if (!current) throw new ReturnConflict('找不到此卡盒')
                    if (current.status === 'ARCHIVED') throw new ReturnConflict('這盒的單卡預購剛剛結束了')
                    // 鎖住後重新讀：期間結帳、退掉的就跳過
                    const rows = await tx.orderCardTicket.findMany({
                        where: { id: { in: chunk }, ...UNPAID_ALLOCATED },
                        orderBy: [{ ticketNo: 'desc' }, { id: 'desc' }],
                        select: returnTicketSelect,
                    })
                    const result = emptyTally()
                    for (const t of rows) {
                        const r = t.returnRequestedAt
                            ? await reviewReturn(tx, t, true, actorUserId)
                            : await adminReturn(tx, t, { backfill: true, reason: DISABLE_RETURN_REASON, actorUserId })
                        result.count++
                        if (r.promoted) result.promoted++
                        else if (r.overfilled) result.overfilled++
                        else result.leftover++
                    }
                    return result
                },
                { timeout: 20000 }
            )
        )
        tally = addTally(tally, part)

        if (error) {
            const reason = error instanceof ReturnConflict ? error.message : serverErrorMessage(error)
            failures.push(`${code}：還有 ${ids.length - part.count} 張沒退（${reason}）`)
        }
    }
    // 退掉的卡遞補或變成剩卡：大廳的剩卡數立刻更新
    if (tally.count > 0) revalidateLobbyLeftovers()
    return { tally, failures }
}

// 停用後的結果訊息
export function disableResultMessage({ tally, failures }: DisableReturnResult) {
    let message = '已停用'
    if (tally.count > 0) {
        message += `，退回 ${tally.count} 張還沒結帳的配卡（遞補給其他號碼牌 ${tally.promoted} 張、成為庫存 ${tally.leftover} 張`
        if (tally.overfilled > 0) message += `、填補超配缺口 ${tally.overfilled} 張`
        message += '）'
    }
    if (failures.length > 0) message += `。以下沒有退完，請到該盒的退卡頁代為退卡：\n${failures.join('\n')}`
    return message
}
