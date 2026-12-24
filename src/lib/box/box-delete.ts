// 刪除整個型錄（卡盒 / 周邊型錄）的規則與資料處理（設定頁最下面「刪除這個型錄」，API：DELETE /api/admin/boxes/[code]）
// - 沒有訂單：照舊直接刪
// - 有訂單、還沒定版：要明確勾「連同訂單一起刪除」（withOrders）才刪；刪前可下載這盒的訂單資料 CSV
// - 有訂單、已定版（任何一次販售按過價格定版）、有人結帳過（純群內現貨的盒沒有定版）、有未結清的補退款，或上過露天（導出張數或露天已賣）：
//   一般刪除擋下，只能封存；管理員可以走「強制刪除」（force + 原因，給測試資料用），但有兩個安全閥（forceDeleteBlock）：
//   還有未結清的退款／補收、已結帳超過 FORCE_DELETE_MAX_CHECKED_OUT 位群友（可能是正式團）一律擋下
// - 一起刪：訂單、每次送出、號碼牌（含退卡申請、整盒號碼牌）、補退款、分卡連結、販售品項、整盒階梯與機密（成本價、覆寫）、販售、品項、卡片、卡盒；操作紀錄保留
// 純函式（boxDeleteBlock、ordersCsvRows）放這裡加測試；資料庫的部分接 Prisma 交易

import type { Prisma } from '@/generated/prisma/client'

type Tx = Prisma.TransactionClient

export type BoxOrderSummary = {
    players: string[] // 下過單的群友（店內暱稱，沒有用 LINE 名稱）：只給刪除前的確認畫面看
    playerIds: string[] // 同上的會員 id：操作紀錄只存 id（清除個資後就查不到名字）
    orders: number // 下過單的群友數（預購＋群內現貨好幾張訂單的同一人只算一位）
    tickets: number // 號碼牌（含已取消；單卡與整盒合計）
    activeTickets: number
    pendingReturns: number // 待審核的退卡申請
    adjustments: number // 補退款（定版後改價、手動調整）
    priceLocked: boolean // 任何一次販售已價格定版
    rutenItems: number // 上過露天的品項數（導出張數或露天已賣大於 0）
    rutenListedQty: number // 掛在露天的導出張數合計
    rutenSoldQty: number // 露天已賣張數合計
    checkedOutPlayers: number // 已結帳的群友數（預購與群內現貨合起來、依人去重）
    checkedOutTotal: number // 結帳金額合計
    openAdjustments: number // 還沒結清的退款／補收
}

// 強制刪除的安全閥：已結帳超過這麼多位群友就不給刪（可能是正式團，真的要刪請用本機腳本）；刻意寫死、不做成設定
export const FORCE_DELETE_MAX_CHECKED_OUT = 3

type DeleteFacts = {
    orders: number
    priceLocked: boolean
    rutenItems?: number
    checkedOutPlayers?: number
    openAdjustments?: number
}

// 一般刪除擋下、要走強制刪除的情況：上過露天，或有訂單而且（已定版／有人結帳／有未結清補退款）
export function needsForceDelete(s: DeleteFacts): boolean {
    if ((s.rutenItems ?? 0) > 0) return true
    return s.orders > 0 && (s.priceLocked || (s.checkedOutPlayers ?? 0) > 0 || (s.openAdjustments ?? 0) > 0)
}

// 強制刪除的安全閥：回傳擋下原因；null = 可以強制刪
export function forceDeleteBlock(s: { checkedOutPlayers: number; openAdjustments: number }): string | null {
    if (s.openAdjustments > 0) return `還有 ${s.openAdjustments} 筆退款／補收沒結清，不能刪除；請先到財務頁結清。`
    if (s.checkedOutPlayers > FORCE_DELETE_MAX_CHECKED_OUT) {
        return `已有 ${s.checkedOutPlayers} 位群友結帳（超過 ${FORCE_DELETE_MAX_CHECKED_OUT} 位，可能是正式團），不能刪除；不再賣了請封存這盒。`
    }
    return null
}

// 回傳擋下的原因；null = 可以刪
// rutenItems：上過露天（導出張數或露天已賣大於 0）的品項數，有就不能刪（露天上還有賣場、或要留賣出紀錄）
export function boxDeleteBlock(s: DeleteFacts & { withOrders: boolean }): string | null {
    if ((s.rutenItems ?? 0) > 0) {
        return `有 ${s.rutenItems} 個品項上過露天，不能刪除。還掛在露天的請露天下架後到露天・庫存「清除導出標記」；露天已賣出的會保留紀錄，不再賣了請保留這個型錄。`
    }
    if (s.orders === 0) return null
    if (s.priceLocked) return `已有 ${s.orders} 位群友下過單，而且價格已定版，不能刪除；不再賣了請封存這盒。`
    if ((s.checkedOutPlayers ?? 0) > 0) return `已有 ${s.checkedOutPlayers} 位群友結帳，不能刪除；不再賣了請封存這盒。`
    if ((s.openAdjustments ?? 0) > 0) return `還有 ${s.openAdjustments} 筆退款／補收沒結清，不能刪除；不再賣了請封存這盒。`
    if (!s.withOrders) return `已有 ${s.orders} 位群友下過單，要連同訂單一起刪除，請勾選確認後再刪。`
    return null
}

const nameOf = (u: { lineDisplayName: string; memberships: { groupNickname: string | null }[] }) => u.memberships[0]?.groupNickname?.trim() || u.lineDisplayName

export async function summarizeBoxOrders(tx: Tx, shopId: string, boxId: number): Promise<BoxOrderSummary> {
    const [orders, cardTickets, activeCardTickets, boxTickets, activeBoxTickets, pendingReturns, adjustments, locked, rutenItems, ruten, openAdjustments] = await Promise.all([
        tx.order.findMany({
            where: { sale: { boxId } },
            orderBy: { id: 'asc' },
            select: {
                checkedOutAt: true,
                checkoutTotal: true,
                user: { select: { id: true, lineDisplayName: true, memberships: { where: { shopId }, select: { groupNickname: true } } } },
            },
        }),
        tx.orderCardTicket.count({ where: { order: { sale: { boxId } } } }),
        tx.orderCardTicket.count({ where: { order: { sale: { boxId } }, status: 'ACTIVE' } }),
        tx.boxTicket.count({ where: { order: { sale: { boxId } } } }),
        tx.boxTicket.count({ where: { order: { sale: { boxId } }, status: 'ACTIVE' } }),
        tx.orderCardTicket.count({ where: { order: { sale: { boxId } }, returnRequestedAt: { not: null } } }),
        tx.orderAdjustment.count({ where: { order: { sale: { boxId } } } }),
        tx.sale.count({ where: { boxId, pricesLockedAt: { not: null } } }),
        tx.cardSku.count({ where: { card: { boxId }, OR: [{ rutenListedQty: { gt: 0 } }, { rutenSoldQty: { gt: 0 } }] } }),
        tx.cardSku.aggregate({ where: { card: { boxId } }, _sum: { rutenListedQty: true, rutenSoldQty: true } }),
        tx.orderAdjustment.count({ where: { order: { sale: { boxId } }, status: 'OPEN' } }),
    ])
    // 群內現貨一人可能有好幾張訂單（預購＋好幾輪現貨）：名單、人數都依人去重
    const buyers = [...new Map(orders.map((o) => [o.user.id, o.user])).values()]
    const checkedOut = orders.filter((o) => o.checkedOutAt)
    return {
        players: buyers.map(nameOf),
        playerIds: buyers.map((u) => u.id),
        orders: buyers.length,
        rutenListedQty: ruten._sum.rutenListedQty ?? 0,
        rutenSoldQty: ruten._sum.rutenSoldQty ?? 0,
        checkedOutPlayers: new Set(checkedOut.map((o) => o.user.id)).size,
        checkedOutTotal: checkedOut.reduce((s, o) => s + (o.checkoutTotal ?? 0), 0),
        openAdjustments,
        tickets: cardTickets + boxTickets,
        activeTickets: activeCardTickets + activeBoxTickets,
        pendingReturns,
        adjustments,
        priceLocked: locked > 0,
        rutenItems,
    }
}

export type OrderCsvTicket = {
    player: string
    sale: string // 預購／群內現貨 #N
    orderedPrice: number | null // 群內現貨下單價（預購沒有）
    cardNumber: string
    cardName: string
    rarity: string
    unitPrice: number | null
    status: string
    allocated: boolean
    returnRequestedAt: Date | null
    createdAt: Date
}

const taipei = (d: Date) =>
    d.toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', hour12: false, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })

// 訂單資料 CSV：一張號碼牌一列（交給 lib/audit/csv 的 toCsv 加 BOM、跳脫）
export function ordersCsvRows(tickets: readonly OrderCsvTicket[]): unknown[][] {
    return [
        ['群友暱稱', '販售', '卡號', '卡名', '稀有度', '下單價', '單價', '狀態', '退卡狀態', '下單時間'],
        ...tickets.map((t) => [
            t.player,
            t.sale,
            t.cardNumber,
            t.cardName,
            t.rarity,
            t.orderedPrice ?? '',
            t.unitPrice ?? '',
            t.status === 'CANCELLED' ? '已取消' : t.allocated ? '有效（已配到）' : '有效',
            t.returnRequestedAt ? '申請退卡中' : '',
            taipei(t.createdAt),
        ]),
    ]
}

export async function loadOrderCsvTickets(shopId: string, boxId: number, db: Tx): Promise<OrderCsvTicket[]> {
    const rows = await db.orderCardTicket.findMany({
        where: { order: { sale: { boxId } } },
        orderBy: [{ orderId: 'asc' }, { ticketNo: 'asc' }, { id: 'asc' }],
        select: {
            status: true,
            isAllocated: true,
            unitPriceSnapshot: true,
            orderedPrice: true,
            returnRequestedAt: true,
            createdAt: true,
            sku: { select: { rarity: true, card: { select: { cardNumber: true, name: true, nameZh: true } } } },
            order: {
                select: {
                    round: true,
                    sale: { select: { kind: true } },
                    user: { select: { lineDisplayName: true, memberships: { where: { shopId }, select: { groupNickname: true } } } },
                },
            },
        },
    })
    // 整盒預購：一張整盒號碼牌一列（單價是結帳時鎖定的每盒價；這支只有管理員能下載）
    const boxRows = await db.boxTicket.findMany({
        where: { order: { sale: { boxId } } },
        orderBy: [{ orderId: 'asc' }, { ticketNo: 'asc' }, { id: 'asc' }],
        select: {
            status: true,
            isAllocated: true,
            createdAt: true,
            order: { select: { boxUnitPriceSnapshot: true, user: { select: { lineDisplayName: true, memberships: { where: { shopId }, select: { groupNickname: true } } } } } },
        },
    })
    const boxCsv: OrderCsvTicket[] = boxRows.map((r) => ({
        player: nameOf(r.order.user),
        sale: '整盒預購',
        orderedPrice: null,
        cardNumber: '整盒',
        cardName: '',
        rarity: '',
        unitPrice: r.order.boxUnitPriceSnapshot,
        status: r.status,
        allocated: r.isAllocated,
        returnRequestedAt: null,
        createdAt: r.createdAt,
    }))
    return [...rows.map((r) => ({
        player: nameOf(r.order.user),
        sale: r.order.sale.kind === 'SHOP' ? `群內現貨 #${r.order.round}` : '預購',
        orderedPrice: r.orderedPrice,
        cardNumber: r.sku.card.cardNumber,
        cardName: r.sku.card.nameZh || r.sku.card.name,
        rarity: r.sku.rarity,
        unitPrice: r.unitPriceSnapshot,
        status: r.status,
        allocated: r.isAllocated,
        returnRequestedAt: r.returnRequestedAt,
        createdAt: r.createdAt,
    })), ...boxCsv]
}

// 依外鍵順序刪掉這盒的所有資料（呼叫端負責先檢查 boxDeleteBlock、記操作紀錄）；回傳要清掉的 R2 圖片
export async function deleteBoxCascade(tx: Tx, boxId: number): Promise<{ cards: number; skus: number; imageUrls: string[] }> {
    const boxRow = await tx.box.findUnique({ where: { id: boxId }, select: { coverImageUrl: true } })
    const images = await tx.cardSku.findMany({ where: { card: { boxId }, rutenImageUrl: { not: null } }, select: { rutenImageUrl: true } })
    const cardImages = await tx.card.findMany({ where: { boxId, imageUrl: { not: null } }, select: { imageUrl: true } })
    const orderWhere = { order: { sale: { boxId } } }
    await tx.orderAdjustment.deleteMany({ where: orderWhere })
    await tx.orderCardTicket.deleteMany({ where: orderWhere })
    await tx.orderSubmission.deleteMany({ where: orderWhere })
    await tx.boxTicket.deleteMany({ where: orderWhere })
    // 整盒預購的機密（覆寫、成本價）：刪除不會讀出內容，直接刪（讀寫仍只走 lib/box-preorder/private）
    await tx.orderPrivate.deleteMany({ where: orderWhere })
    await tx.order.deleteMany({ where: { sale: { boxId } } })
    const saleIds = (await tx.sale.findMany({ where: { boxId }, select: { id: true } })).map((x) => x.id)
    await tx.pickLink.deleteMany({ where: { saleId: { in: saleIds } } })
    await tx.saleBoxTier.deleteMany({ where: { saleId: { in: saleIds } } })
    await tx.salePrivate.deleteMany({ where: { saleId: { in: saleIds } } })
    await tx.saleItem.deleteMany({ where: { sale: { boxId } } })
    await tx.sale.deleteMany({ where: { boxId } })
    const skus = await tx.cardSku.deleteMany({ where: { card: { boxId } } })
    const cards = await tx.card.deleteMany({ where: { boxId } })
    await tx.box.delete({ where: { id: boxId } })
    return {
        cards: cards.count,
        skus: skus.count,
        imageUrls: [boxRow?.coverImageUrl ?? null, ...images.map((s) => s.rutenImageUrl), ...cardImages.map((c) => c.imageUrl)].filter((u): u is string => !!u),
    }
}
