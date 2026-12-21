import { getCurrentShopId, shopSaleWhere } from '@/lib/core/shop'
import { NextResponse } from 'next/server'
import { prisma } from '@/lib/core/prisma'
import { requireAdmin } from '@/lib/core/current-user'
import { MAX_PRICE } from '@/lib/order/bill'
import { BoxConflict, lockBox } from '@/lib/core/box-lock'
import { parseExpected, staleItems } from '@/lib/core/stale-values'
import { StaleValueConflict, skuLabels, staleConflict } from '@/lib/core/stale-conflict'
import { groupIdsBy } from '@/lib/core/group-ids'
import { serverErrorMessage } from '@/lib/core/api-error'
import { revalidateLobbyLeftovers } from '@/lib/order/lobby-leftovers'

// 設定品項（卡 × 稀有度）單價；price 為 null 代表清除定價
// body: { items: [{ skuId: number, price: number | null }] }
// - 定版前：可隨時修改
// - 定版後：只能幫「還沒定價」的品項定價（例如剩卡，沒有人為它付過錢）；
//   已有價格的品項要用「定版後改價」（填原因、自動為已結帳的玩家記錄退款）
export async function PUT(request: Request, { params }: { params: Promise<{ code: string }> }) {
    try {
        const auth = await requireAdmin()
        if ('error' in auth) return auth.error

        const { code } = await params
        const body = await request.json()
        if (!Array.isArray(body?.items) || body.items.length === 0) {
            return NextResponse.json({ success: false, error: '缺少 items' }, { status: 400 })
        }

        // expected：載入時看到的價格；有人剛改過時整批不存、回 409 帶最新價格（見 lib/core/stale-values）
        const items: { skuId: number; price: number | null; expected?: number | null }[] = []
        for (const item of body.items) {
            const skuId = Number(item?.skuId)
            const price = item?.price === null ? null : Number(item?.price)
            const expected = parseExpected(item?.expected)
            if (
                !Number.isInteger(skuId) ||
                expected === 'invalid' ||
                (price !== null && (!Number.isInteger(price) || price < 0 || price > MAX_PRICE))
            ) {
                return NextResponse.json(
                    { success: false, error: `價格需為 0 ~ ${MAX_PRICE.toLocaleString()} 的整數` },
                    { status: 400 }
                )
            }
            items.push({ skuId, price, ...(expected !== undefined ? { expected } : {}) })
        }

        const box = await prisma.sale.findFirst({ where: await shopSaleWhere(code), select: { id: true, boxId: true } })
        if (!box) {
            return NextResponse.json({ success: false, error: '找不到此卡盒' }, { status: 404 })
        }

        const skuIds = [...new Set(items.map((i) => i.skuId))]
        // 同一個品項出現兩次（兩個價格）會不知道以哪個為準：直接擋下
        if (skuIds.length !== items.length) return NextResponse.json({ success: false, error: '同一個品項重複出現，請重新整理後再試' }, { status: 400 })
        // 同價格的品項合併成一次 updateMany，品項很多時也只需要少數幾次查詢
        const now = new Date()
        const byPrice = groupIdsBy(items, (i) => i.price, (i) => i.skuId)

        await prisma.$transaction(async (tx) => {
            // 鎖住卡盒，定版狀態與原本的價格都以交易內讀到的為準（避免剛好在定版的同時改價）
            const current = await lockBox(tx, box.id)
            if (!current) throw new BoxConflict('找不到此卡盒')
            const skus = (
                await tx.saleItem.findMany({
                    where: { saleId: box.id, skuId: { in: skuIds } },
                    select: { skuId: true, referencePrice: true },
                })
            ).map((i) => ({ id: i.skuId, referencePrice: i.referencePrice }))
            if (skus.length !== skuIds.length) throw new BoxConflict('包含不屬於此卡盒的品項', 400)
            const currentPrice = new Map(skus.map((s) => [s.id, s.referencePrice]))
            const stale = staleItems(items, currentPrice)
            if (stale.length > 0) throw staleConflict(stale, currentPrice, await skuLabels(tx, stale.map((s) => s.skuId)), (v) => (v === null ? '未定價' : `$${v}`))

            if (current.pricesLockedAt) {
                // 定版後：只能幫還沒定價的品項定價，不能清除或修改已有的價格
                if (skus.some((s) => s.referencePrice !== null)) {
                    throw new BoxConflict('價格已定版：已有價格的品項請用「改價」並填寫原因')
                }
                if (items.some((i) => i.price === null)) throw new BoxConflict('價格已定版，不能清除定價')
            }

            const before = Object.fromEntries(skus.map((s) => [s.id, s.referencePrice]))
            for (const [price, ids] of byPrice) {
                await tx.saleItem.updateMany({
                    where: { saleId: box.id, skuId: { in: ids } },
                    data: { referencePrice: price, priceUpdatedAt: now },
                })
            }
            await tx.auditLog.create({
                data: {
                    shopId: await getCurrentShopId(),
                    boxId: box.boxId,
                    saleId: box.id,
                    actorUserId: auth.user.id,
                    actionType: 'SKU_PRICE_UPDATE',
                    beforeVal: before,
                    afterVal: Object.fromEntries(items.map((i) => [i.skuId, i.price])),
                },
            })
        })

        // 定版後才定價的剩卡變成買得到：大廳的剩卡數立刻更新
        revalidateLobbyLeftovers()
        return NextResponse.json({ success: true, message: `已更新 ${items.length} 個品項的價格` })
    } catch (error) {
        if (error instanceof StaleValueConflict) {
            return NextResponse.json({ success: false, error: error.message, conflicts: error.conflicts }, { status: 409 })
        }
        if (error instanceof BoxConflict) {
            return NextResponse.json({ success: false, error: error.message }, { status: error.status })
        }
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}
