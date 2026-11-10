import { shopBoxWhere } from '@/lib/core/shop'
import { NextResponse } from 'next/server'
import { prisma } from '@/lib/core/prisma'
import { getCurrentUser } from '@/lib/core/current-user'
import { serverErrorMessage } from '@/lib/core/api-error'
import { qtyNoticeSkuIds } from '@/lib/order/my-order-rules'

// 我的訂單（單一卡盒）：只回卡盒基本資料與自己的有效明細，不帶整份卡表
export async function GET(_request: Request, { params }: { params: Promise<{ code: string }> }) {
    try {
        const user = await getCurrentUser()
        if (!user) {
            return NextResponse.json({ success: false, error: '請先登入' }, { status: 401 })
        }

        const { code } = await params
        const box = await prisma.box.findUnique({
            where: await shopBoxWhere(code),
            select: {
                id: true,
                code: true,
                name: true,
                status: true,
                openAt: true,
                closeAt: true,
                allocatedAt: true,
                pricesLockedAt: true,
            },
        })
        if (!box) {
            return NextResponse.json({ success: false, error: '找不到此卡盒' }, { status: 404 })
        }

        const order = await prisma.order.findUnique({
            where: { boxId_userId: { boxId: box.id, userId: user.id } },
            select: {
                checkedOutAt: true,
                checkoutTotal: true,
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
                                referencePrice: true,
                                pulledQty: true,
                                card: { select: { cardNumber: true, name: true, nameZh: true } },
                            },
                        },
                    },
                },
            },
        })

        // 公布配卡後被調低開出張數的紀錄與原因：只給受影響的群友（這個品項有沒配到的卡），見 qtyNoticeSkuIds
        const mySkuIds = [...new Set((order?.tickets ?? []).map((t) => t.skuId))]
        const qtyNoticeIds = qtyNoticeSkuIds(order?.tickets ?? [])
        const qtyLogs =
            qtyNoticeIds.length > 0
                ? await prisma.auditLog.findMany({
                      where: { boxId: box.id, actionType: 'PULLED_QTY_DECREASE', skuId: { in: qtyNoticeIds } },
                      orderBy: { createdAt: 'asc' },
                      select: { skuId: true, beforeVal: true, afterVal: true, createdAt: true },
                  })
                : []
        const qtyChanges = qtyLogs.map((l) => {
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
                      where: { boxId: box.id, actionType: 'SKU_REPRICE_LOCKED', skuId: { in: mySkuIds } },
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
            tickets: order?.tickets ?? [],
            adjustments: order?.adjustments ?? [],
            checkout: order?.checkedOutAt
                ? { checkedOutAt: order.checkedOutAt, checkoutTotal: order.checkoutTotal }
                : null,
        })
    } catch (error: any) {
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}
