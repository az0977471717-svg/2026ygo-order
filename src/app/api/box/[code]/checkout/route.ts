import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { getCurrentUser } from '@/lib/current-user'

type CheckoutResult = { error: string; status: number; code?: string } | { total: number }

// 玩家結帳：確認配到的卡與金額，結帳後單價鎖在每張卡上，之後管理員改價不影響
// body: { expectedTotal: number }  玩家畫面上看到的金額；與伺服器重新計算的不同時拒絕，避免照舊價格確認
// 條件：配卡已公布、價格已定版、尚未結帳、至少配到一張、配到的卡全部已定價、沒有審核中的退卡申請
export async function POST(request: Request, { params }: { params: Promise<{ code: string }> }) {
    try {
        const user = await getCurrentUser()
        if (!user) {
            return NextResponse.json({ success: false, error: '請先登入' }, { status: 401 })
        }
        if (user.status !== 'APPROVED') {
            return NextResponse.json({ success: false, error: '帳號未通過審核，無法操作' }, { status: 403 })
        }

        const body = await request.json().catch(() => ({}))
        const expectedTotal = Number(body?.expectedTotal)
        if (!Number.isInteger(expectedTotal)) {
            return NextResponse.json({ success: false, error: '缺少確認金額' }, { status: 400 })
        }

        const { code } = await params
        const box = await prisma.box.findUnique({ where: { code } })
        if (!box) {
            return NextResponse.json({ success: false, error: '找不到此卡盒' }, { status: 404 })
        }
        if (!box.allocatedAt) {
            return NextResponse.json({ success: false, error: '尚未公布配卡結果，還不能結帳' }, { status: 409 })
        }
        // 價格定版後才能結帳，避免有人用改價前、有人用改價後的價格結帳
        if (!box.pricesLockedAt) {
            return NextResponse.json({ success: false, error: '管理員還沒定版價格，定版後才能結帳' }, { status: 409 })
        }

        const result = await prisma.$transaction(async (tx): Promise<CheckoutResult> => {
            const order = await tx.order.findUnique({
                where: { boxId_userId: { boxId: box.id, userId: user.id } },
                include: {
                    tickets: {
                        where: { status: 'ACTIVE', isAllocated: true },
                        include: { sku: { include: { card: true } } },
                    },
                },
            })
            if (!order || order.tickets.length === 0) return { error: '沒有配到的卡，不需要結帳', status: 409 }
            if (order.checkedOutAt) return { error: '已經結帳過了', status: 409 }
            if (order.tickets.some((t) => t.returnRequestedAt)) {
                return { error: '有退卡申請審核中，請等管理員審核或撤回申請後再結帳', status: 409 }
            }
            // 之前結帳過、單價已鎖定的卡（例如結帳後又買剩卡、重新結帳）沿用鎖定的單價，只鎖定新的卡
            const toLock = order.tickets.filter((t) => t.unitPriceSnapshot === null)
            const unpriced = toLock.filter((t) => t.sku.referencePrice === null)
            if (unpriced.length > 0) {
                const names = [...new Set(unpriced.map((t) => `${t.sku.card.name}（${t.sku.rarity}）`))]
                return { error: `以下卡片尚未定價，請等管理員定價後再結帳：${names.join('、')}`, status: 409 }
            }

            const total = order.tickets.reduce((sum, t) => sum + (t.unitPriceSnapshot ?? t.sku.referencePrice ?? 0), 0)
            if (total !== expectedTotal) {
                return {
                    error: `價格已變動，目前金額為 $${total.toLocaleString('zh-TW')}，請確認後再結帳`,
                    status: 409,
                    code: 'PRICE_CHANGED',
                }
            }

            const now = new Date()
            // 條件更新：同時按兩次結帳時，只有一次會成功
            const updated = await tx.order.updateMany({
                where: { id: order.id, checkedOutAt: null },
                data: { checkedOutAt: now, checkoutTotal: total },
            })
            if (updated.count === 0) throw new Error('已經結帳過了')

            // 依單價分組鎖定，品項很多時也只需要少數幾次查詢
            const byPrice = new Map<number, number[]>()
            for (const t of toLock) {
                const price = t.sku.referencePrice as number
                byPrice.set(price, [...(byPrice.get(price) ?? []), t.id])
            }
            let locked = 0
            for (const [price, ids] of byPrice) {
                const r = await tx.orderCardTicket.updateMany({
                    where: { id: { in: ids }, status: 'ACTIVE', isAllocated: true, unitPriceSnapshot: null },
                    data: { unitPriceSnapshot: price },
                })
                locked += r.count
            }
            // 讀取後若配到的卡有變動（例如同時有遞補），整筆結帳取消，請玩家重新確認
            const allocatedNow = await tx.orderCardTicket.count({
                where: { orderId: order.id, status: 'ACTIVE', isAllocated: true },
            })
            if (locked !== toLock.length || allocatedNow !== order.tickets.length) {
                throw new Error('配到的卡剛剛有變動，請重新整理後再結帳')
            }

            await tx.auditLog.create({
                data: {
                    boxId: box.id,
                    actorUserId: user.id,
                    targetUserId: user.id,
                    actionType: 'ORDER_CHECKOUT',
                    ticketIds: order.tickets.map((t) => t.id),
                    afterVal: {
                        checkedOutAt: now,
                        checkoutTotal: total,
                        prices: Object.fromEntries(
                            order.tickets.map((t) => [t.id, t.unitPriceSnapshot ?? t.sku.referencePrice])
                        ),
                    },
                },
            })
            return { total }
        })

        if ('error' in result) {
            return NextResponse.json(
                { success: false, error: result.error, code: result.code },
                { status: result.status }
            )
        }
        return NextResponse.json({
            success: true,
            message: `結帳完成，金額 $${result.total.toLocaleString('zh-TW')}`,
        })
    } catch (error: any) {
        return NextResponse.json({ success: false, error: error.message }, { status: 500 })
    }
}
