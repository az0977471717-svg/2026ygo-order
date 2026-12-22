import { NextResponse } from 'next/server'
import type { Prisma } from '@/generated/prisma/client'
import { prisma } from '@/lib/core/prisma'
import { getCurrentShopId } from '@/lib/core/shop'
import { requireStaff } from '@/lib/core/current-user'
import { isAdmin } from '@/lib/core/roles'
import { BoxConflict } from '@/lib/core/box-lock'
import { serverErrorMessage } from '@/lib/core/api-error'
import { cardName, displayName } from '@/lib/box/display-name'
import { OrderConflict, parseOrderItems } from '@/lib/order/place-order'
import { parseSubmissionKey } from '@/lib/order/submission'
import { revalidateLobbyLeftovers } from '@/lib/order/lobby-leftovers'
import { ReturnConflict } from '@/lib/returns/return-review'
import { ShopPriceChanged, parseSeenPrices, placeShopOrder } from '@/lib/shop/place-shop-order'
import { shopCheckoutInTx } from '@/lib/shop/shop-checkout'
import { shopReturnInTx } from '@/lib/shop/shop-admin'
import { shopState } from '@/lib/shop/shop-rules'
import { shopStock } from '@/lib/shop/shop-stock'

// 後台群內現貨訂單（訂購明細頁「群內現貨」）
// GET：每張群內現貨訂單（群友、第幾張、明細、結帳 / 收款 / 交卡狀態）；?stock=1 另外回傳代加用的現貨清單（有張數、有價格的）
// POST body.action：
// - add { userId, items, prices, submissionKey }：代加現貨（規則同群友自己買，lib/shop/place-shop-order；群內現貨停止後仍可代加）
// - deliver { orderId, delivered }：標記已交卡 / 取消交卡
// - confirm { orderIds }：確認收款（只限已結帳、還沒確認的）
// - checkout { orderId, expectedTotal }：代結帳並確認收款
// - cancelPay { orderId }：取消收款（只有管理員）
// - return { ticketIds, reason }：代為退卡（只限同一張訂單、還沒結帳的卡；不遞補，回到還能賣）

const MAX_BATCH = 200
const MAX_REASON = 200

type Ctx = { params: Promise<{ code: string }> }

async function findShopSale(code: string) {
    return prisma.sale.findFirst({
        where: { kind: 'SHOP', box: { shopId: await getCurrentShopId(), code } },
        select: { id: true, boxId: true, status: true, openAt: true, leftoverClosedAt: true },
    })
}

export async function GET(request: Request, { params }: Ctx) {
    try {
        const auth = await requireStaff()
        if ('error' in auth) return auth.error
        const sale = await findShopSale((await params).code)
        if (!sale) return NextResponse.json({ success: true, state: 'DRAFT', orders: [], stock: [] })

        const orders = await prisma.order.findMany({
            where: { saleId: sale.id },
            orderBy: { id: 'asc' },
            select: {
                id: true,
                userId: true,
                round: true,
                checkedOutAt: true,
                checkoutTotal: true,
                paidConfirmedAt: true,
                deliveredAt: true,
                user: { select: { lineDisplayName: true, memberships: { where: { shopId: auth.user.shopId }, select: { groupNickname: true, status: true } } } },
                tickets: {
                    where: { status: 'ACTIVE' },
                    orderBy: { id: 'asc' },
                    select: {
                        id: true,
                        skuId: true,
                        orderedPrice: true,
                        createdAt: true,
                        sku: { select: { rarity: true, card: { select: { cardNumber: true, name: true, nameZh: true } } } },
                    },
                },
            },
        })
        const rows = orders
            .filter((o) => o.tickets.length > 0)
            .map((o) => {
                const m = o.user.memberships[0]
                const items = new Map<string, { skuId: number; cardNumber: string; name: string; nameJp: string; rarity: string; price: number; ticketIds: number[] }>()
                for (const t of o.tickets) {
                    const price = t.orderedPrice ?? 0
                    const key = `${t.skuId}:${price}`
                    const it = items.get(key) ?? {
                        skuId: t.skuId,
                        cardNumber: t.sku.card.cardNumber,
                        name: cardName(t.sku.card),
                        nameJp: t.sku.card.name,
                        rarity: t.sku.rarity,
                        price,
                        ticketIds: [],
                    }
                    it.ticketIds.push(t.id)
                    items.set(key, it)
                }
                return {
                    id: o.id,
                    userId: o.userId,
                    name: displayName({ groupNickname: m?.groupNickname ?? null, lineDisplayName: o.user.lineDisplayName }),
                    disabled: m?.status === 'DISABLED',
                    round: o.round,
                    placedAt: o.tickets[0].createdAt,
                    checkedOutAt: o.checkedOutAt,
                    checkoutTotal: o.checkoutTotal,
                    paidConfirmedAt: o.paidConfirmedAt,
                    deliveredAt: o.deliveredAt,
                    qty: o.tickets.length,
                    total: o.tickets.reduce((s, t) => s + (t.orderedPrice ?? 0), 0),
                    items: [...items.values()].sort((a, b) => a.cardNumber.localeCompare(b.cardNumber) || a.skuId - b.skuId),
                }
            })

        let stock: unknown[] = []
        if (new URL(request.url).searchParams.get('stock') === '1') {
            const map = await shopStock(prisma, sale.boxId)
            const ids = [...map.entries()].filter(([, s]) => s.qty > 0 && s.price !== null).map(([id]) => id)
            const skus = await prisma.cardSku.findMany({
                where: { id: { in: ids } },
                select: { id: true, rarity: true, card: { select: { cardNumber: true, name: true, nameZh: true } } },
            })
            stock = skus
                .map((s) => ({
                    skuId: s.id,
                    cardNumber: s.card.cardNumber,
                    name: cardName(s.card),
                    nameJp: s.card.name,
                    rarity: s.rarity,
                    qty: map.get(s.id)!.qty,
                    price: map.get(s.id)!.price!,
                }))
                .sort((a, b) => a.cardNumber.localeCompare(b.cardNumber) || a.skuId - b.skuId)
        }
        return NextResponse.json({ success: true, state: shopState(sale), orders: rows, stock })
    } catch (error) {
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}

export async function POST(request: Request, { params }: Ctx) {
    try {
        const auth = await requireStaff()
        if ('error' in auth) return auth.error
        const body = await request.json().catch(() => ({}))
        const action = body?.action
        const sale = await findShopSale((await params).code)
        if (!sale) return NextResponse.json({ success: false, error: '這盒還沒有群內現貨' }, { status: 404 })
        const shopId = await getCurrentShopId()
        const bad = (error: string, status = 400) => NextResponse.json({ success: false, error }, { status })

        if (action === 'add') {
            const userId = typeof body?.userId === 'string' ? body.userId : ''
            if (!userId) return bad('請選擇群友')
            const parsed = parseOrderItems(body?.items)
            if ('error' in parsed) return bad(parsed.error)
            const seenPrices = parseSeenPrices(body?.prices)
            const submissionKey = parseSubmissionKey(body?.submissionKey)
            if (!seenPrices || submissionKey === undefined) return bad('缺少必要參數或格式錯誤')
            const member = await prisma.shopMember.findUnique({
                where: { shopId_userId: { shopId: auth.user.shopId, userId } },
                select: { groupNickname: true, status: true, user: { select: { lineDisplayName: true } } },
            })
            if (!member) return bad('找不到此會員', 404)
            if (member.status === 'DISABLED') return bad('這位會員已停用，不能代為下單', 409)
            const r = await placeShopOrder({
                userId,
                shopSaleId: sale.id,
                boxId: sale.boxId,
                items: parsed.items,
                seenPrices,
                actorUserId: auth.user.id,
                byAdmin: true,
                submissionKey,
            })
            revalidateLobbyLeftovers()
            const name = displayName({ groupNickname: member.groupNickname, lineDisplayName: member.user.lineDisplayName })
            return NextResponse.json({ success: true, message: `已替「${name}」加入 ${r.createdCount} 張現貨（現貨第 ${r.round} 張訂單）。` })
        }

        if (action === 'confirm') {
            const ids: number[] = Array.isArray(body?.orderIds) ? [...new Set<number>(body.orderIds.map(Number).filter(Number.isInteger))] : []
            if (ids.length === 0 || ids.length > MAX_BATCH) return bad('請選擇訂單')
            const done = await prisma.$transaction(async (tx) => {
                const orders = await tx.order.findMany({
                    where: { id: { in: ids }, saleId: sale.id, checkedOutAt: { not: null }, paidConfirmedAt: null },
                    select: { id: true, userId: true, round: true, checkoutTotal: true },
                })
                const now = new Date()
                const ok: typeof orders = []
                for (const o of orders) {
                    const r = await tx.order.updateMany({ where: { id: o.id, paidConfirmedAt: null }, data: { paidConfirmedAt: now, paidConfirmedBy: auth.user.id } })
                    if (r.count !== 1) continue
                    ok.push(o)
                    await tx.auditLog.create({
                        data: { shopId, boxId: sale.boxId, saleId: sale.id, actorUserId: auth.user.id, targetUserId: o.userId, actionType: 'PAYMENT_CONFIRM', afterVal: { total: o.checkoutTotal ?? 0, shop: true, round: o.round } },
                    })
                }
                return ok
            })
            const total = done.reduce((s, o) => s + (o.checkoutTotal ?? 0), 0)
            const skipped = ids.length - done.length
            return NextResponse.json({
                success: true,
                message: `已確認收款 ${done.length} 張現貨訂單，共 $${total.toLocaleString('zh-TW')}。` + (skipped > 0 ? `\n略過 ${skipped} 張（還沒結帳或已經確認過）。` : ''),
            })
        }

        if (action === 'return') {
            const ids: number[] = Array.isArray(body?.ticketIds) ? [...new Set<number>(body.ticketIds.map(Number))] : []
            if (ids.length === 0 || ids.length > MAX_BATCH || !ids.every(Number.isInteger)) return bad('參數錯誤')
            const reason = typeof body?.reason === 'string' ? body.reason.trim() : ''
            if (!reason) return bad('請填寫原因（例如：12/23 LINE 告知，已同意）')
            if (reason.length > MAX_REASON) return bad(`原因限 ${MAX_REASON} 字`)
            const orderIds = await prisma.orderCardTicket.findMany({ where: { id: { in: ids } }, select: { orderId: true }, distinct: ['orderId'] })
            if (orderIds.length > 1) return bad('一次只能退同一張訂單的卡', 409)
            const count = await prisma.$transaction((tx) => shopReturnInTx(tx, sale, ids, { reason, actorUserId: auth.user.id }))
            // 退回的卡回到還能賣：大廳現貨張數立刻更新
            revalidateLobbyLeftovers()
            return NextResponse.json({ success: true, message: `已代為退卡 ${count} 張，卡回到庫存（目前剩餘）。` })
        }

        const orderId = Number(body?.orderId)
        if (!Number.isInteger(orderId)) return bad('缺少必要參數或格式錯誤')
        const order = await prisma.order.findFirst({
            where: { id: orderId, saleId: sale.id },
            select: { id: true, userId: true, round: true, checkedOutAt: true, deliveredAt: true, paidConfirmedAt: true, paidConfirmedBy: true, checkoutTotal: true },
        })
        if (!order) return bad('找不到這張訂單', 404)
        const log = (tx: Prisma.TransactionClient, actionType: string, afterVal: object, beforeVal?: object) =>
            tx.auditLog.create({
                data: { shopId, boxId: sale.boxId, saleId: sale.id, actorUserId: auth.user.id, targetUserId: order.userId, actionType, afterVal, beforeVal },
            })

        if (action === 'deliver') {
            if (typeof body?.delivered !== 'boolean') return bad('參數錯誤')
            const delivered: boolean = body.delivered
            const ok = await prisma.$transaction(async (tx) => {
                const r = await tx.order.updateMany({
                    where: { id: order.id, deliveredAt: delivered ? null : { not: null } },
                    data: { deliveredAt: delivered ? new Date() : null },
                })
                if (r.count === 0) return false
                await log(tx, delivered ? 'SHOP_DELIVER' : 'SHOP_DELIVER_CANCEL', { round: order.round })
                return true
            })
            if (!ok) return bad(delivered ? '這張訂單已經交卡了' : '這張訂單還沒交卡', 409)
            return NextResponse.json({ success: true, message: delivered ? `現貨第 ${order.round} 張訂單已交卡。` : '已取消交卡。' })
        }

        if (action === 'checkout') {
            const expectedTotal = Number(body?.expectedTotal)
            if (!Number.isInteger(expectedTotal)) return bad('缺少確認金額')
            const member = await prisma.shopMember.findUnique({ where: { shopId_userId: { shopId: auth.user.shopId, userId: order.userId } }, select: { status: true } })
            if (member?.status === 'DISABLED') return bad('這位會員已停用，不能代結帳', 409)
            const result = await prisma.$transaction(async (tx) => {
                const r = await shopCheckoutInTx(tx, sale, order.id, order.userId, auth.user.id, expectedTotal, true)
                if ('error' in r) return r
                await tx.order.update({ where: { id: r.orderId }, data: { paidConfirmedAt: new Date(), paidConfirmedBy: auth.user.id } })
                await log(tx, 'PAYMENT_CONFIRM', { total: r.total, withCheckout: true, shop: true, round: r.round })
                return r
            })
            if ('error' in result) return NextResponse.json({ success: false, error: result.error, code: result.code }, { status: result.status })
            return NextResponse.json({ success: true, message: `已代結帳並確認收款 $${result.total.toLocaleString('zh-TW')}（現貨第 ${result.round} 張訂單）。` })
        }

        if (action === 'cancelPay') {
            if (!isAdmin(auth.user)) return bad('只有管理員可以取消收款', 403)
            const ok = await prisma.$transaction(async (tx) => {
                const r = await tx.order.updateMany({ where: { id: order.id, paidConfirmedAt: { not: null } }, data: { paidConfirmedAt: null, paidConfirmedBy: null } })
                if (r.count === 0) return false
                await log(tx, 'PAYMENT_CANCEL', { total: order.checkoutTotal ?? 0, shop: true, round: order.round, confirmedAt: order.paidConfirmedAt, confirmedBy: order.paidConfirmedBy })
                return true
            })
            if (!ok) return bad('這張訂單還沒有確認收款', 409)
            return NextResponse.json({ success: true, message: '已取消收款，這張訂單回到「待店長確認」。' })
        }

        return bad('不支援的操作')
    } catch (error) {
        if (error instanceof ShopPriceChanged) return NextResponse.json({ success: false, error: error.message, code: error.code }, { status: error.status })
        if (error instanceof OrderConflict) return NextResponse.json({ success: false, error: error.message }, { status: error.status })
        if (error instanceof ReturnConflict) return NextResponse.json({ success: false, error: error.message }, { status: 409 })
        if (error instanceof BoxConflict) return NextResponse.json({ success: false, error: error.message }, { status: error.status })
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}
