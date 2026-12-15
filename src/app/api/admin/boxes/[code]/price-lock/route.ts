import { getCurrentShopId, shopSaleWhere } from '@/lib/core/shop'
import { NextResponse } from 'next/server'
import { prisma } from '@/lib/core/prisma'
import { requireAdmin } from '@/lib/core/current-user'
import { BoxConflict, lockBox } from '@/lib/core/box-lock'
import { serverErrorMessage } from '@/lib/core/api-error'
import { priceLockDenial } from '@/lib/box/price-lock-rules'

// 價格定版 / 解除定版  body: { lock: boolean }
// - 定版：必須已截單（lib/box/price-lock-rules）、有人訂購的品項都必須已定價；定版後玩家才能結帳，管理員不能直接改價（要用「定版後改價」）
// - 解除定版：只限還沒有人結帳（有人結帳後整體改價對已結帳的人不公平，改用定版後改價 + 退款）
export async function POST(request: Request, { params }: { params: Promise<{ code: string }> }) {
    try {
        const auth = await requireAdmin()
        if ('error' in auth) return auth.error

        const body = await request.json().catch(() => ({}))
        if (typeof body?.lock !== 'boolean') {
            return NextResponse.json({ success: false, error: '參數錯誤' }, { status: 400 })
        }

        // box：這盒的販售（目前一盒一次販售）
        const box = await prisma.sale.findFirst({
            where: await shopSaleWhere((await params).code),
            select: { id: true, boxId: true },
        })
        if (!box) return NextResponse.json({ success: false, error: '找不到此卡盒' }, { status: 404 })

        await prisma.$transaction(async (tx) => {
            // 鎖住卡盒：與結帳、改價依序執行，檢查與更新都以交易內的最新狀態為準
            // （例如解除定版時，剛完成的結帳一定會被算到）
            const current = await lockBox(tx, box.id)
            if (!current) throw new BoxConflict('找不到此卡盒')

            if (body.lock) {
                if (current.pricesLockedAt) throw new BoxConflict('已經定版')
                // 截單前不能定版（規則見 lib/box/price-lock-rules）
                const denial = priceLockDenial(current)
                if (denial) throw new BoxConflict(denial)
                // 已公布配卡時只檢查有配到卡（isAllocated: true）的品項；公布前檢查所有有人訂購的品項
                const published = !!current.allocatedAt
                const unpriced = await tx.saleItem.findMany({
                    where: {
                        saleId: box.id,
                        referencePrice: null,
                        sku: {
                            tickets: {
                                some: {
                                    status: 'ACTIVE',
                                    ...(published ? { isAllocated: true } : {}),
                                    order: { saleId: box.id },
                                },
                            },
                        },
                    },
                    select: { sku: { select: { rarity: true, card: { select: { cardNumber: true } } } } },
                    orderBy: { skuId: 'asc' },
                })
                if (unpriced.length > 0) {
                    const list = unpriced.slice(0, 10).map(({ sku }) => `${sku.card.cardNumber} ${sku.rarity}`)
                    throw new BoxConflict(
                        `還有 ${unpriced.length} 個${published ? '已配到卡' : '有人訂購'}的品項沒有定價：${list.join('、')}${unpriced.length > 10 ? '…' : ''}`
                    )
                }
            } else {
                if (!current.pricesLockedAt) throw new BoxConflict('尚未定版')
                const checkedOut = await tx.order.count({ where: { saleId: box.id, checkedOutAt: { not: null } } })
                if (checkedOut > 0) {
                    throw new BoxConflict(
                        `已有 ${checkedOut} 位玩家結帳，不能解除定版；需要改價請用「定版後改價」，會自動為已結帳的玩家記錄退款`
                    )
                }
            }

            const now = new Date()
            await tx.sale.update({ where: { id: box.id }, data: { pricesLockedAt: body.lock ? now : null } })
            await tx.auditLog.create({
                data: {
                    shopId: await getCurrentShopId(),
                    boxId: box.boxId,
                    saleId: box.id,
                    actorUserId: auth.user.id,
                    actionType: body.lock ? 'PRICE_LOCK' : 'PRICE_UNLOCK',
                    beforeVal: { pricesLockedAt: current.pricesLockedAt },
                    afterVal: { pricesLockedAt: body.lock ? now : null },
                },
            })
        })

        return NextResponse.json({
            success: true,
            message: body.lock ? '價格已定版，玩家配卡公布後即可結帳' : '已解除定版，可以重新修改價格',
        })
    } catch (error: any) {
        if (error instanceof BoxConflict) {
            return NextResponse.json({ success: false, error: error.message }, { status: 409 })
        }
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}
