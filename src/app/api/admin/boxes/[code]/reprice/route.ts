import { getCurrentShopId, shopSaleWhere } from '@/lib/core/shop'
import { NextResponse } from 'next/server'
import { prisma } from '@/lib/core/prisma'
import { cardName } from '@/lib/box/display-name'
import { requireAdmin } from '@/lib/core/current-user'
import { MAX_PRICE, formatPrice } from '@/lib/order/bill'
import { BoxConflict, lockBox } from '@/lib/core/box-lock'
import { computeRepriceRefund, type RepriceTicket } from '@/lib/order/reprice-refund'
import { serverErrorMessage } from '@/lib/core/api-error'

// 定版後改價  body: { skuId, price, reason, kind }
// - kind（必填）：
//   · CORRECTION 修正價格（訂錯價）：已結帳的玩家降價時自動記一筆退款（OPEN，待玩家確認收到）
//   · MARKET 行情調整（折舊跌價、上調）：已結帳的玩家不退款，維持結帳時的價格；還沒結帳的玩家在「我的訂單」看到調整說明
// - 不論哪一種，還沒結帳的玩家直接用新價格；漲價都不向已結帳的玩家補收（需要時請用手動調整）
// - 修正價格的退款以「訂單 × 品項」計算，只退「改價前的價格 → 新價格」這一段：
//   退款 = min(已付金額 − 先前因改價已記錄的退款, 改價前的價格 × 張數) − 新價格 × 張數
//   例：結帳 100、行情調整降到 80（不退）、再修正成 70 → 只退 10（不會把折舊的 20 也退出去）；
//   同一個品項修正多次也不會重複退款
export async function POST(request: Request, { params }: { params: Promise<{ code: string }> }) {
    try {
        const auth = await requireAdmin()
        if ('error' in auth) return auth.error

        const body = await request.json().catch(() => ({}))
        const skuId = Number(body?.skuId)
        const price = Number(body?.price)
        const reason = typeof body?.reason === 'string' ? body.reason.trim() : ''
        const kind = body?.kind
        if (kind !== 'CORRECTION' && kind !== 'MARKET') {
            return NextResponse.json({ success: false, error: '請選擇改價類型：修正價格或行情調整' }, { status: 400 })
        }
        if (!Number.isInteger(skuId) || !Number.isInteger(price) || price < 0 || price > MAX_PRICE) {
            return NextResponse.json({ success: false, error: `價格需為 0 ~ ${MAX_PRICE.toLocaleString()} 的整數` }, { status: 400 })
        }
        if (!reason || reason.length > 200) {
            return NextResponse.json({ success: false, error: '請填寫改價原因（限 200 字），會顯示給玩家' }, { status: 400 })
        }

        const box = await prisma.sale.findFirst({
            where: await shopSaleWhere((await params).code),
            select: { id: true, boxId: true, pricesLockedAt: true },
        })
        if (!box) return NextResponse.json({ success: false, error: '找不到此卡盒' }, { status: 404 })
        if (!box.pricesLockedAt) {
            return NextResponse.json({ success: false, error: '尚未定版，請直接修改價格' }, { status: 409 })
        }
        const item = await prisma.saleItem.findUnique({
            where: { saleId_skuId: { saleId: box.id, skuId } },
            select: {
                referencePrice: true,
                sku: { select: { id: true, rarity: true, card: { select: { cardNumber: true, name: true, nameZh: true } } } },
            },
        })
        if (!item) return NextResponse.json({ success: false, error: '找不到此品項' }, { status: 404 })
        const sku = { ...item.sku, referencePrice: item.referencePrice }
        if (sku.referencePrice === price) {
            return NextResponse.json({ success: false, error: '價格沒有變動' }, { status: 400 })
        }

        const label = `${sku.card.cardNumber} ${cardName(sku.card)}（${sku.rarity}）`
        const shopId = await getCurrentShopId()
        const result = await prisma.$transaction(async (tx) => {
            // 鎖住卡盒：與結帳依序執行，正在進行的結帳完成後才改價，退款才算得到剛結帳的玩家
            const current = await lockBox(tx, box.id)
            if (!current?.pricesLockedAt) throw new BoxConflict('定版狀態剛剛有變動（已解除定版），請重新整理')

            // 改價前的價格以交易內讀到的為準
            const itemWhere = { saleId_skuId: { saleId: box.id, skuId: sku.id } }
            const latest = await tx.saleItem.findUnique({ where: itemWhere, select: { referencePrice: true } })
            const priceBefore = latest?.referencePrice ?? null
            if (priceBefore === price) throw new BoxConflict('價格沒有變動', 400)
            await tx.saleItem.update({ where: itemWhere, data: { referencePrice: price, priceUpdatedAt: new Date() } })

            const writeAudit = (refunds: { orderId: number; amount: number }[]) =>
                tx.auditLog.create({
                    data: {
                        shopId,
                        boxId: box.boxId,
                        saleId: box.id,
                        actorUserId: auth.user.id,
                        actionType: 'SKU_REPRICE_LOCKED',
                        skuId: sku.id,
                        beforeVal: { price: priceBefore },
                        afterVal: { price, reason, kind, refunds },
                    },
                })

            // 行情調整：已結帳的不退款
            if (kind === 'MARKET') {
                await writeAudit([])
                return { refunds: [] as { orderId: number; amount: number }[], priceBefore }
            }

            // 已結帳且配到這個品項的明細（依訂單分組）
            // 以明細上鎖定的單價判斷是否已付，第一次結帳與剩卡補結帳的卡都算
            const tickets = await tx.orderCardTicket.findMany({
                where: {
                    skuId: sku.id,
                    status: 'ACTIVE',
                    isAllocated: true,
                    unitPriceSnapshot: { not: null },
                    order: { saleId: box.id },
                },
                select: { id: true, orderId: true, unitPriceSnapshot: true, refundedAmount: true },
            })
            const paid = new Map<number, RepriceTicket[]>()
            for (const t of tickets) {
                const list = paid.get(t.orderId) ?? []
                list.push({ id: t.id, snapshot: t.unitPriceSnapshot ?? 0, refunded: t.refundedAmount })
                paid.set(t.orderId, list)
            }
            if (paid.size === 0) {
                await writeAudit([])
                return { refunds: [] as { orderId: number; amount: number }[], priceBefore }
            }

            // 逐張計算：先前因改價已退的金額記在每張的 refundedAmount（不論退款是否已結清）
            const refunds: { orderId: number; amount: number }[] = []
            const ticketRefunds: { id: number; amount: number }[] = []
            for (const [orderId, list] of paid) {
                const r = computeRepriceRefund({ tickets: list, priceBefore, newPrice: price })
                if (r.total > 0) refunds.push({ orderId, amount: r.total })
                ticketRefunds.push(...r.perTicket)
            }
            // 同金額的一起更新，減少查詢次數
            const byAmount = new Map<number, number[]>()
            for (const t of ticketRefunds) byAmount.set(t.amount, [...(byAmount.get(t.amount) ?? []), t.id])
            for (const [amount, ids] of byAmount) {
                await tx.orderCardTicket.updateMany({ where: { id: { in: ids } }, data: { refundedAmount: { increment: amount } } })
            }
            if (refunds.length > 0) {
                await tx.orderAdjustment.createMany({
                    data: refunds.map((r) => ({
                        orderId: r.orderId,
                        amount: -r.amount,
                        reason: `${label} 改價為 ${formatPrice(price)}：${reason}`,
                        source: 'PRICE_CHANGE',
                        skuId: sku.id,
                        createdBy: auth.user.id,
                    })),
                })
            }
            await writeAudit(refunds)
            return { refunds, priceBefore }
        })

        const total = result.refunds.reduce((sum, r) => sum + r.amount, 0)
        return NextResponse.json({
            success: true,
            message:
                `${label} 已改為 ${formatPrice(price)}。` +
                (kind === 'MARKET'
                    ? '行情調整：已結帳的玩家不退款，還沒結帳的玩家會看到調整說明。'
                    : result.refunds.length > 0
                    ? `已為 ${result.refunds.length} 位已結帳的玩家記錄退款，共 ${formatPrice(total)}，可在「財務」查看。`
                    : '沒有需要退款的已結帳玩家。'),
        })
    } catch (error: any) {
        if (error instanceof BoxConflict) {
            return NextResponse.json({ success: false, error: error.message }, { status: 409 })
        }
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}
