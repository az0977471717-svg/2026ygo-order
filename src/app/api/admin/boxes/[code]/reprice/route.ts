import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { cardName } from '@/lib/display-name'
import { requireAdmin } from '@/lib/current-user'
import { MAX_PRICE, formatPrice } from '@/lib/bill'
import { BoxConflict, lockBox } from '@/lib/box-lock'

// 定版後改價  body: { skuId, price, reason }
// - 更新品項單價：還沒結帳的玩家直接用新價格
// - 已結帳的玩家：降價時自動記一筆退款（OPEN，待玩家確認收到）；
//   漲價不向已結帳的玩家補收（他們照定版價格結帳），需要時請用手動調整
// - 退款以「訂單 × 品項」計算：已付金額（結帳鎖定單價加總）− 先前因改價已記錄的退款 − 新價格 × 張數，
//   所以同一個品項改價多次也不會重複退款
export async function POST(request: Request, { params }: { params: Promise<{ code: string }> }) {
    try {
        const auth = await requireAdmin()
        if ('error' in auth) return auth.error

        const body = await request.json().catch(() => ({}))
        const skuId = Number(body?.skuId)
        const price = Number(body?.price)
        const reason = typeof body?.reason === 'string' ? body.reason.trim() : ''
        if (!Number.isInteger(skuId) || !Number.isInteger(price) || price < 0 || price > MAX_PRICE) {
            return NextResponse.json({ success: false, error: `價格需為 0 ~ ${MAX_PRICE.toLocaleString()} 的整數` }, { status: 400 })
        }
        if (!reason || reason.length > 200) {
            return NextResponse.json({ success: false, error: '請填寫改價原因（限 200 字），會顯示給玩家' }, { status: 400 })
        }

        const box = await prisma.box.findUnique({
            where: { code: (await params).code },
            select: { id: true, pricesLockedAt: true },
        })
        if (!box) return NextResponse.json({ success: false, error: '找不到此卡盒' }, { status: 404 })
        if (!box.pricesLockedAt) {
            return NextResponse.json({ success: false, error: '尚未定版，請直接修改價格' }, { status: 409 })
        }
        const sku = await prisma.cardSku.findFirst({
            where: { id: skuId, card: { boxId: box.id } },
            select: { id: true, rarity: true, referencePrice: true, card: { select: { cardNumber: true, name: true, nameZh: true } } },
        })
        if (!sku) return NextResponse.json({ success: false, error: '找不到此品項' }, { status: 404 })
        if (sku.referencePrice === price) {
            return NextResponse.json({ success: false, error: '價格沒有變動' }, { status: 400 })
        }

        const label = `${sku.card.cardNumber} ${cardName(sku.card)}（${sku.rarity}）`
        const result = await prisma.$transaction(async (tx) => {
            // 鎖住卡盒：與結帳依序執行，正在進行的結帳完成後才改價，退款才算得到剛結帳的玩家
            const current = await lockBox(tx, box.id)
            if (!current?.pricesLockedAt) throw new BoxConflict('定版狀態剛剛有變動（已解除定版），請重新整理')

            await tx.cardSku.update({ where: { id: sku.id }, data: { referencePrice: price, priceUpdatedAt: new Date() } })

            // 已結帳且配到這個品項的明細（依訂單分組）
            // 以明細上鎖定的單價判斷是否已付，第一次結帳與剩卡補結帳的卡都算
            const tickets = await tx.orderCardTicket.findMany({
                where: {
                    skuId: sku.id,
                    status: 'ACTIVE',
                    isAllocated: true,
                    unitPriceSnapshot: { not: null },
                },
                select: { orderId: true, unitPriceSnapshot: true },
            })
            const paid = new Map<number, { qty: number; total: number }>()
            for (const t of tickets) {
                const p = paid.get(t.orderId) ?? { qty: 0, total: 0 }
                p.qty++
                p.total += t.unitPriceSnapshot ?? 0
                paid.set(t.orderId, p)
            }
            if (paid.size === 0) return { refunds: [] as { orderId: number; amount: number }[] }

            // 先前因改價已記錄的退款（不論是否已結清）
            const previous = await tx.orderAdjustment.groupBy({
                by: ['orderId'],
                where: { orderId: { in: [...paid.keys()] }, skuId: sku.id, source: 'PRICE_CHANGE' },
                _sum: { amount: true },
            })
            const refunded = new Map(previous.map((p) => [p.orderId, -(p._sum.amount ?? 0)]))

            const refunds: { orderId: number; amount: number }[] = []
            for (const [orderId, p] of paid) {
                const refund = p.total - (refunded.get(orderId) ?? 0) - price * p.qty
                if (refund > 0) refunds.push({ orderId, amount: refund })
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
            return { refunds }
        })

        await prisma.auditLog.create({
            data: {
                boxId: box.id,
                actorUserId: auth.user.id,
                actionType: 'SKU_REPRICE_LOCKED',
                skuId: sku.id,
                beforeVal: { price: sku.referencePrice },
                afterVal: { price, reason, refunds: result.refunds },
            },
        })

        const total = result.refunds.reduce((sum, r) => sum + r.amount, 0)
        return NextResponse.json({
            success: true,
            message:
                `${label} 已改為 ${formatPrice(price)}。` +
                (result.refunds.length > 0
                    ? `已為 ${result.refunds.length} 位已結帳的玩家記錄退款，共 ${formatPrice(total)}，可在「財務」查看。`
                    : '沒有需要退款的已結帳玩家。'),
        })
    } catch (error: any) {
        if (error instanceof BoxConflict) {
            return NextResponse.json({ success: false, error: error.message }, { status: 409 })
        }
        return NextResponse.json({ success: false, error: error.message }, { status: 500 })
    }
}
