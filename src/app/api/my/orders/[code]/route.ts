import { shopSaleWhere } from '@/lib/core/shop'
import { NextResponse } from 'next/server'
import { prisma } from '@/lib/core/prisma'
import { getCurrentUser } from '@/lib/core/current-user'
import { serverErrorMessage } from '@/lib/core/api-error'
import { qtyNoticeSkuIds } from '@/lib/order/my-order-rules'

// 我的訂單（單一卡盒）：只回卡盒基本資料與自己的有效明細（預購），不帶整份卡表；群內現貨訂單在 ./shop
export async function GET(_request: Request, { params }: { params: Promise<{ code: string }> }) {
    try {
        const user = await getCurrentUser()
        if (!user) {
            return NextResponse.json({ success: false, error: '請先登入' }, { status: 401 })
        }

        const { code } = await params
        // 這盒的販售（目前一盒一次販售）；box.id = 販售 id
        const sale = await prisma.sale.findFirst({
            where: await shopSaleWhere(code),
            select: {
                id: true,
                status: true,
                openAt: true,
                closeAt: true,
                allocatedAt: true,
                pricesLockedAt: true,
                leftoverClosedAt: true,
                box: { select: { code: true, name: true, mode: true } },
            },
        })
        const box = sale && {
            id: sale.id,
            code: sale.box.code,
            name: sale.box.name,
            itemMode: sale.box.mode === 'ITEM',
            status: sale.status,
            openAt: sale.openAt,
            closeAt: sale.closeAt,
            allocatedAt: sale.allocatedAt,
            pricesLockedAt: sale.pricesLockedAt,
            leftoverClosedAt: sale.leftoverClosedAt,
        }
        if (!box || box.status === 'DRAFT') {
            // 沒有預購、只有群內現貨的盒子（周邊、直接開盒）：只回盒名，現貨訂單另外載入（./shop）
            const shop = await prisma.sale.findFirst({
                where: { kind: 'SHOP', status: { not: 'DRAFT' }, box: (await shopSaleWhere(code)).box },
                select: { box: { select: { code: true, name: true, mode: true } } },
            })
            if (shop) return NextResponse.json({ success: true, box: null, shopOnly: shop.box })
            return NextResponse.json({ success: false, error: '找不到此卡盒' }, { status: 404 })
        }

        const order = await prisma.order.findUnique({
            where: { saleId_userId_round: { saleId: box.id, userId: user.id, round: 1 } },
            select: {
                checkedOutAt: true,
                checkoutTotal: true,
                paidConfirmedAt: true,
                // 結帳後的退款 / 補收
                adjustments: {
                    orderBy: { createdAt: 'asc' },
                    select: { id: true, amount: true, reason: true, status: true, createdAt: true, closeNote: true },
                },
                tickets: {
                    where: { status: 'ACTIVE' },
                    orderBy: [{ ticketNo: 'asc' }, { id: 'asc' }],
                    select: {
                        id: true,
                        skuId: true,
                        ticketNo: true,
                        isAllocated: true,
                        unitPriceSnapshot: true,
                        createdAt: true,
                        returnRequestedAt: true,
                        sku: {
                            select: {
                                id: true,
                                rarity: true,
                                card: { select: { cardNumber: true, name: true, nameZh: true } },
                            },
                        },
                    },
                },
            },
        })

        // 價格與開出張數在這次販售的販售品項上，補回號碼牌的品項（回傳格式不變）
        const mySkuIds = [...new Set((order?.tickets ?? []).map((t) => t.skuId))]
        const items =
            mySkuIds.length > 0
                ? await prisma.saleItem.findMany({
                      where: { saleId: box.id, skuId: { in: mySkuIds } },
                      select: { skuId: true, referencePrice: true, pulledQty: true },
                  })
                : []
        const itemOf = new Map(items.map((i) => [i.skuId, i]))
        const tickets = (order?.tickets ?? []).map((t) => ({
            ...t,
            sku: { ...t.sku, referencePrice: itemOf.get(t.skuId)?.referencePrice ?? null, pulledQty: itemOf.get(t.skuId)?.pulledQty ?? null },
        }))

        // 公布配卡後被調低開出張數的紀錄與原因：只給受影響的群友（這個品項有沒配到的卡），見 qtyNoticeSkuIds
        const qtyNoticeIds = qtyNoticeSkuIds(tickets)
        const qtyLogs =
            qtyNoticeIds.length > 0
                ? await prisma.auditLog.findMany({
                      where: { saleId: box.id, actionType: 'PULLED_QTY_DECREASE', skuId: { in: qtyNoticeIds } },
                      orderBy: { createdAt: 'asc' },
                      select: { skuId: true, beforeVal: true, afterVal: true, createdAt: true },
                  })
                : []
        // 沒填原因的調低（當時沒人排隊、只是剩卡變少）不通知
        const qtyChanges = qtyLogs.filter((l) => !!(l.afterVal as { reason?: string } | null)?.reason).map((l) => {
            const before = (l.beforeVal ?? {}) as { pulledQty?: number | null }
            const after = (l.afterVal ?? {}) as { pulledQty?: number | null; reason?: string }
            return {
                skuId: l.skuId,
                before: before.pulledQty ?? null,
                after: after.pulledQty ?? null,
                reason: after.reason ?? '',
                createdAt: l.createdAt,
            }
        })

        // 我訂的品項中，定版後的改價（修正價格、行情調整），給還沒結帳的群友看現在的價格怎麼來的
        // （已結帳的卡維持結帳時的價格；修正價格的退款另有退款紀錄）
        const priceLogs =
            mySkuIds.length > 0
                ? await prisma.auditLog.findMany({
                      where: { saleId: box.id, actionType: 'SKU_REPRICE_LOCKED', skuId: { in: mySkuIds } },
                      orderBy: { createdAt: 'asc' },
                      select: { skuId: true, beforeVal: true, afterVal: true, createdAt: true },
                  })
                : []
        const priceChanges = priceLogs
            .map((l) => {
                const before = (l.beforeVal ?? {}) as { price?: number | null }
                const after = (l.afterVal ?? {}) as { price?: number; reason?: string; kind?: string }
                return { skuId: l.skuId, kind: after.kind, before: before.price ?? null, after: after.price ?? null, reason: after.reason ?? '', createdAt: l.createdAt }
            })
            // 早期沒有分類的改價都會退差價，等同修正價格
            .map((c) => ({ ...c, kind: c.kind === 'MARKET' ? 'MARKET' : 'CORRECTION' }))

        const { id: _boxId, ...boxInfo } = box
        void _boxId
        return NextResponse.json({
            success: true,
            box: boxInfo,
            qtyChanges,
            priceChanges,
            tickets,
            adjustments: order?.adjustments ?? [],
            checkout: order?.checkedOutAt
                ? { checkedOutAt: order.checkedOutAt, checkoutTotal: order.checkoutTotal, paidConfirmedAt: order.paidConfirmedAt }
                : null,
        })
    } catch (error) {
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}
