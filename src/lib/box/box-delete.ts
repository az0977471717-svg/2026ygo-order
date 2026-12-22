// 刪除整個型錄（卡盒 / 周邊型錄）的規則與資料處理（設定頁最下面「刪除這個型錄」，API：DELETE /api/admin/boxes/[code]）
// - 沒有訂單：照舊直接刪
// - 有訂單、還沒定版：要明確勾「連同訂單一起刪除」（withOrders）才刪；刪前可下載這盒的訂單資料 CSV
// - 有訂單、已定版（任何一次販售按過價格定版）：不能刪，只能封存（帳已經算出來，群友可能已結帳）
// - 一起刪：訂單、每次送出、號碼牌（含退卡申請）、補退款、分卡連結、販售品項、販售、品項、卡片、卡盒；操作紀錄保留
// 純函式（boxDeleteBlock、ordersCsvRows）放這裡加測試；資料庫的部分接 Prisma 交易

import type { Prisma } from '@/generated/prisma/client'

type Tx = Prisma.TransactionClient

export type BoxOrderSummary = {
    players: string[] // 下過單的群友（店內暱稱，沒有用 LINE 名稱）：只給刪除前的確認畫面看
    playerIds: string[] // 同上的會員 id：操作紀錄只存 id（清除個資後就查不到名字）
    orders: number // 訂單數（一位群友一筆）
    tickets: number // 號碼牌（含已取消）
    activeTickets: number
    pendingReturns: number // 待審核的退卡申請
    adjustments: number // 補退款（定版後改價、手動調整）
    priceLocked: boolean // 任何一次販售已價格定版
    rutenItems: number // 撥給過露天的品項數（在露天或露天已賣大於 0）
}

// 回傳擋下的原因；null = 可以刪
// rutenItems：撥給過露天（在露天或露天已賣大於 0）的品項數，有就不能刪（露天上還有賣場、或要留賣出紀錄）
export function boxDeleteBlock(s: { orders: number; priceLocked: boolean; withOrders: boolean; rutenItems?: number }): string | null {
    if ((s.rutenItems ?? 0) > 0) {
        return `有 ${s.rutenItems} 個品項撥給過露天，不能刪除。還在露天的請先到露天／庫存頁撥回；露天已賣出的會保留紀錄，不再賣了請保留這個型錄。`
    }
    if (s.orders === 0) return null
    if (s.priceLocked) return `已有 ${s.orders} 位群友下過單，而且價格已定版，不能刪除；不再賣了請封存這盒。`
    if (!s.withOrders) return `已有 ${s.orders} 位群友下過單，要連同訂單一起刪除，請勾選確認後再刪。`
    return null
}

const nameOf = (u: { lineDisplayName: string; memberships: { groupNickname: string | null }[] }) => u.memberships[0]?.groupNickname?.trim() || u.lineDisplayName

export async function summarizeBoxOrders(tx: Tx, shopId: string, boxId: number): Promise<BoxOrderSummary> {
    const [orders, tickets, activeTickets, pendingReturns, adjustments, locked, rutenItems] = await Promise.all([
        tx.order.findMany({
            where: { sale: { boxId } },
            orderBy: { id: 'asc' },
            select: { user: { select: { id: true, lineDisplayName: true, memberships: { where: { shopId }, select: { groupNickname: true } } } } },
        }),
        tx.orderCardTicket.count({ where: { order: { sale: { boxId } } } }),
        tx.orderCardTicket.count({ where: { order: { sale: { boxId } }, status: 'ACTIVE' } }),
        tx.orderCardTicket.count({ where: { order: { sale: { boxId } }, returnRequestedAt: { not: null } } }),
        tx.orderAdjustment.count({ where: { order: { sale: { boxId } } } }),
        tx.sale.count({ where: { boxId, pricesLockedAt: { not: null } } }),
        tx.cardSku.count({ where: { card: { boxId }, OR: [{ rutenQty: { gt: 0 } }, { rutenSoldQty: { gt: 0 } }] } }),
    ])
    // 群內現貨一人可能有好幾張訂單：名單只列一次
    const buyers = [...new Map(orders.map((o) => [o.user.id, o.user])).values()]
    return {
        players: buyers.map(nameOf),
        playerIds: buyers.map((u) => u.id),
        orders: orders.length,
        tickets,
        activeTickets,
        pendingReturns,
        adjustments,
        priceLocked: locked > 0,
        rutenItems,
    }
}

export type OrderCsvTicket = {
    player: string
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
        ['群友暱稱', '卡號', '卡名', '稀有度', '單價', '狀態', '退卡狀態', '下單時間'],
        ...tickets.map((t) => [
            t.player,
            t.cardNumber,
            t.cardName,
            t.rarity,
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
            returnRequestedAt: true,
            createdAt: true,
            sku: { select: { rarity: true, card: { select: { cardNumber: true, name: true, nameZh: true } } } },
            order: { select: { user: { select: { lineDisplayName: true, memberships: { where: { shopId }, select: { groupNickname: true } } } } } },
        },
    })
    return rows.map((r) => ({
        player: nameOf(r.order.user),
        cardNumber: r.sku.card.cardNumber,
        cardName: r.sku.card.nameZh || r.sku.card.name,
        rarity: r.sku.rarity,
        unitPrice: r.unitPriceSnapshot,
        status: r.status,
        allocated: r.isAllocated,
        returnRequestedAt: r.returnRequestedAt,
        createdAt: r.createdAt,
    }))
}

// 依外鍵順序刪掉這盒的所有資料（呼叫端負責先檢查 boxDeleteBlock、記操作紀錄）；回傳要清掉的 R2 圖片
export async function deleteBoxCascade(tx: Tx, boxId: number): Promise<{ cards: number; skus: number; imageUrls: string[] }> {
    const images = await tx.cardSku.findMany({ where: { card: { boxId }, rutenImageUrl: { not: null } }, select: { rutenImageUrl: true } })
    const cardImages = await tx.card.findMany({ where: { boxId, imageUrl: { not: null } }, select: { imageUrl: true } })
    const orderWhere = { order: { sale: { boxId } } }
    await tx.orderAdjustment.deleteMany({ where: orderWhere })
    await tx.orderCardTicket.deleteMany({ where: orderWhere })
    await tx.orderSubmission.deleteMany({ where: orderWhere })
    await tx.order.deleteMany({ where: { sale: { boxId } } })
    await tx.pickLink.deleteMany({ where: { saleId: { in: (await tx.sale.findMany({ where: { boxId }, select: { id: true } })).map((x) => x.id) } } })
    await tx.saleItem.deleteMany({ where: { sale: { boxId } } })
    await tx.sale.deleteMany({ where: { boxId } })
    const skus = await tx.cardSku.deleteMany({ where: { card: { boxId } } })
    const cards = await tx.card.deleteMany({ where: { boxId } })
    await tx.box.delete({ where: { id: boxId } })
    return {
        cards: cards.count,
        skus: skus.count,
        imageUrls: [...images.map((s) => s.rutenImageUrl), ...cardImages.map((c) => c.imageUrl)].filter((u): u is string => !!u),
    }
}
