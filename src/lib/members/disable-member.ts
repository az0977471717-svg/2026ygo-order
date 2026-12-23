import 'server-only'

import { prisma } from '@/lib/core/prisma'
import { lockBox } from '@/lib/core/box-lock'
import { serverErrorMessage } from '@/lib/core/api-error'
import { adminReturn, ReturnConflict, returnTicketSelect, reviewReturn } from '@/lib/returns/return-review'
import { addTally, emptyTally, runReturnChunks, type ReturnTally } from '@/lib/returns/return-batch'
import { UNPAID_ALLOCATED } from '@/lib/members/disabled-where'
import { revalidateLobbyLeftovers } from '@/lib/order/lobby-leftovers'
import { shopReturnInTx } from '@/lib/shop/shop-admin'
import { returnDisabledBoxes } from '@/lib/box-preorder/box-preorder'

// 停用會員時的未結案項目與退回配卡（規則見 lib/members/disabled-where）
// - 排隊中、還沒配到的號碼牌：不動（配卡與遞補會跳過停用者，重新核准後恢復）
// - 配到、還沒結帳的卡，盒子還沒封存：退回，遞補給排隊的人或成為剩卡；有退卡申請的直接核准
// - 已結帳的卡：交易已完成，不動
// - 已封存的盒子：卡無法重新分配，留著當壞帳（催結帳不算停用者，財務頁另外列出）
// - 群內現貨還沒結帳的卡：退回庫存（還能賣），不遞補
// - 整盒預購：公布後配到、還沒結帳的盒子退回並遞補給排隊的人；排隊中的號碼牌保留（配盒時跳過）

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
            checkedOutAt: true,
            tickets: { where: { status: 'ACTIVE', unitPriceSnapshot: null }, select: { isAllocated: true } },
            boxTickets: { where: { status: 'ACTIVE' }, select: { isAllocated: true } },
            _count: { select: { adjustments: { where: { status: 'OPEN' } } } },
        },
    })
    // 群內現貨一個人可能有好幾張訂單：同一次販售合併成一列
    const bySale = new Map<number, MemberOpenSale>()
    for (const o of orders) {
        const s = bySale.get(o.saleId) ?? {
            saleId: o.saleId,
            boxCode: o.sale.box.code,
            boxName: o.sale.box.name,
            archived: o.sale.status === 'ARCHIVED',
            waiting: 0,
            unpaid: 0,
            openAdjustments: 0,
        }
        s.waiting += o.tickets.filter((t) => !t.isAllocated).length
        s.unpaid += o.tickets.filter((t) => t.isAllocated).length
        // 整盒預購：結帳是整張訂單一起，沒結帳的配到盒子算未結帳
        if (!o.checkedOutAt) {
            s.waiting += o.boxTickets.filter((t) => !t.isAllocated).length
            s.unpaid += o.boxTickets.filter((t) => t.isAllocated).length
        }
        s.openAdjustments += o._count.adjustments
        bySale.set(o.saleId, s)
    }
    return [...bySale.values()].filter((s) => s.waiting + s.unpaid + s.openAdjustments > 0)
}

export type DisableReturnResult = { tally: ReturnTally; failures: string[]; boxes?: number }

// 退回這位會員在還沒封存的盒子裡配到、還沒結帳的卡（呼叫前已把會員改成停用，遞補不會再補給他）
// 每盒分批處理（lib/returns/return-batch）；某盒失敗不影響其他盒，失敗的盒子回報在 failures，可到退卡頁代為退卡
export async function returnUnpaidCards(shopId: string, userId: string, actorUserId: string): Promise<DisableReturnResult> {
    const tickets = await prisma.orderCardTicket.findMany({
        where: { ...UNPAID_ALLOCATED, order: { userId, sale: { box: { shopId }, status: { not: 'ARCHIVED' } } } },
        // 同一盒由大號碼牌往小退（同代為退卡）
        orderBy: [{ ticketNo: 'desc' }, { id: 'desc' }],
        select: { id: true, order: { select: { saleId: true, sale: { select: { kind: true, boxId: true, box: { select: { code: true } } } } } } },
    })
    const bySale = new Map<number, { code: string; ids: number[] }>()
    const shopSales = new Map<number, { boxId: number; code: string; ids: number[] }>()
    for (const t of tickets) {
        if (t.order.sale.kind === 'SHOP') {
            const s = shopSales.get(t.order.saleId) ?? { boxId: t.order.sale.boxId, code: t.order.sale.box.code, ids: [] }
            s.ids.push(t.id)
            shopSales.set(t.order.saleId, s)
            continue
        }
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
    // 群內現貨：還沒結帳的卡退回庫存（還能賣），不遞補
    for (const [saleId, { boxId, code, ids }] of shopSales) {
        const { tally: part, error } = await runReturnChunks(ids, async (chunk) => {
            const count = await prisma.$transaction(
                (tx) => shopReturnInTx(tx, { id: saleId, boxId }, chunk, { reason: DISABLE_RETURN_REASON, actorUserId }),
                { timeout: 20000 }
            )
            return { ...emptyTally(), count, leftover: count }
        })
        tally = addTally(tally, part)
        if (error) {
            const reason = error instanceof ReturnConflict ? error.message : serverErrorMessage(error)
            failures.push(`${code}（群內現貨）：還有 ${ids.length - part.count} 張沒退（${reason}）`)
        }
    }
    // 整盒預購：配到沒結帳的盒子退回並遞補
    let boxes = 0
    try {
        boxes = await prisma.$transaction((tx) => returnDisabledBoxes(tx, { shopId, userId, actorUserId }), { timeout: 20000 })
    } catch (error) {
        failures.push(`整盒預購：沒有退完（${error instanceof ReturnConflict ? error.message : serverErrorMessage(error)}），請到整盒預購頁代為退盒`)
    }
    // 退掉的卡遞補或變成剩卡、群內現貨的卡回到還能賣：大廳的現貨張數立刻更新
    if (tally.count > 0) revalidateLobbyLeftovers()
    return { tally, failures, boxes }
}

// 停用後的結果訊息
export function disableResultMessage({ tally, failures, boxes = 0 }: DisableReturnResult) {
    let message = '已停用'
    if (boxes > 0) message += `，退回 ${boxes} 盒還沒結帳的整盒預購（遞補給排隊的人）`
    if (tally.count > 0) {
        message += `，退回 ${tally.count} 張還沒結帳的配卡（遞補給其他號碼牌 ${tally.promoted} 張、成為庫存 ${tally.leftover} 張`
        if (tally.overfilled > 0) message += `、填補超配缺口 ${tally.overfilled} 張`
        message += '）'
    }
    if (failures.length > 0) message += `。以下沒有退完，請到該盒的退卡頁代為退卡：\n${failures.join('\n')}`
    return message
}
