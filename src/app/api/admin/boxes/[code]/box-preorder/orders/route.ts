import { NextResponse } from 'next/server'
import { prisma } from '@/lib/core/prisma'
import { requireStaff } from '@/lib/core/current-user'
import { getCurrentShopId } from '@/lib/core/shop'
import { isAdmin } from '@/lib/core/roles'
import { serverErrorMessage } from '@/lib/core/api-error'
import { BoxConflict, lockBox } from '@/lib/core/box-lock'
import { revalidateBox } from '@/lib/box/catalog'
import { MAX_REASON, isAdminOnlyOrder, parsePrice } from '@/lib/box-preorder/box-preorder-rules'
import { boxSaleSelect, checkoutBoxOrder, currentGroupPrice, findBoxPreorder, groupTotal, proxyReturn } from '@/lib/box-preorder/box-preorder'
import { loadAdminBoxView } from '@/lib/box-preorder/admin-view'
import { PrivateDenied, getOverride, setOverride, unitPricesFor } from '@/lib/box-preorder/private'

// 整盒預購的單張訂單操作：POST body { action, orderId, ... }
// - 'return'   { count, reason }  代為退盒：先退沒配到的、再退配到的；已結帳的自動開退款；公布後退掉的配盒遞補給排隊的人
// - 'override' { price: number | null, note? }  管理員覆寫每盒單價（結帳後不能改）
// - 'checkout' { expectedTotal }  店長代結帳
// - 'confirmPaid' / 'cancelPaid'  確認收款 / 取消
// - 'deliver' / 'undeliver'       已交盒 / 取消
// 權限：覆寫只有管理員；有專屬設定的訂單（adminOnly）助手不能退盒、代結帳、確認收款（看不到金額）；交盒助手都能做

type Params = { params: Promise<{ code: string }> }
const fail = (error: string, status = 400) => NextResponse.json({ success: false, error }, { status })

export async function POST(request: Request, { params }: Params) {
    try {
        const auth = await requireStaff()
        if ('error' in auth) return auth.error
        const code = (await params).code
        const shopId = await getCurrentShopId()
        const body = await request.json().catch(() => ({}))
        const action = String(body?.action ?? '')
        const orderId = Number(body?.orderId)
        if (!Number.isInteger(orderId)) return fail('參數錯誤')
        const sale = await findBoxPreorder(prisma, shopId, code)
        if (!sale) return fail('這盒沒有整盒預購', 404)
        const order = await prisma.order.findFirst({ where: { id: orderId, saleId: sale.id }, select: { id: true, userId: true, checkedOutAt: true } })
        if (!order) return fail('找不到這張訂單', 404)
        const admin = isAdmin(auth.user)
        // 取消收款只限管理員（跟單卡預購、群內現貨一致）
        if (!admin && action === 'cancelPaid') return fail('只有管理員可以取消收款確認', 403)
        // 助手碰到只給管理員的訂單（有專屬設定，或結帳鎖定的單價跟團購價不同）：看不到金額，跟錢有關的都由管理員處理
        // 在交易內、鎖住這個整盒預購後判斷，避免判斷完到動手之間設定被改
        const guardMoney = async (tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0]) => {
            if (admin) return
            await lockBox(tx, sale.id)
            const o = await tx.order.findUniqueOrThrow({ where: { id: orderId }, select: { id: true, userId: true, boxUnitPriceSnapshot: true } })
            const s = await tx.sale.findUniqueOrThrow({ where: { id: sale.id }, select: boxSaleSelect })
            const groupPrice = currentGroupPrice(s, await groupTotal(tx, sale.id, shopId))
            const p = (await unitPricesFor(tx, { saleId: sale.id, shopId, groupPrice, orders: [o] })).get(o.id)!
            if (isAdminOnlyOrder(p.hasPrivate, o.boxUnitPriceSnapshot, groupPrice)) throw new PrivateDenied('這張訂單由管理員收款，請找管理員處理')
        }
        const log = (tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0], actionType: string, afterVal: object) =>
            tx.auditLog.create({ data: { shopId, boxId: sale.boxId, saleId: sale.id, actorUserId: auth.user.id, targetUserId: order.userId, actionType, afterVal } })
        let message = ''

        if (action === 'return') {
            const count = body?.count
            const reason = String(body?.reason ?? '').trim()
            if (typeof count !== 'number' || !Number.isInteger(count)) return fail('退盒數格式錯誤')
            if (!reason || reason.length > MAX_REASON) return fail(`請填原因（${MAX_REASON} 字內）`)
            const r = await prisma.$transaction(async (tx) => {
                await guardMoney(tx)
                const result = await proxyReturn(tx, { saleId: sale.id, shopId, orderId, count, reason, actorUserId: auth.user.id })
                await log(tx, 'BOX_PROXY_RETURN', { count, reason, allocatedReturned: result.allocatedReturned, refund: result.refund, filledUsers: result.filledUsers })
                return result
            })
            message = `已代為退 ${r.cancelled} 盒` + (r.refund > 0 ? `，已開退款 $${r.refund.toLocaleString()}` : '') + (r.filledUsers.length > 0 ? `，遞補給 ${r.filledUsers.length} 位群友` : '')
        } else if (action === 'override') {
            if (!admin) throw new PrivateDenied()
            const raw = body?.price
            let price: number | null = null
            if (raw !== null && raw !== '' && raw !== undefined) {
                const p = parsePrice(raw, '每盒單價')
                if (!p.ok) return fail(p.error)
                price = p.value
            }
            const note = typeof body?.note === 'string' && body.note.trim() ? body.note.trim().slice(0, MAX_REASON) : null
            await prisma.$transaction(async (tx) => {
                await lockBox(tx, sale.id)
                const o = await tx.order.findUniqueOrThrow({ where: { id: orderId }, select: { checkedOutAt: true } })
                if (o.checkedOutAt) throw new BoxConflict('已經結帳了，不能再改單價（要調整請用退款／補收）')
                const before = await getOverride(auth.user, tx, orderId)
                await setOverride(auth.user, tx, orderId, price, note)
                await log(tx, 'BOX_PRICE_OVERRIDE', { before, after: price })
            })
            message = price === null ? '已取消覆寫' : `已把這張單的每盒單價設成 $${price.toLocaleString()}`
        } else if (action === 'checkout') {
            const expectedTotal = body?.expectedTotal
            if (typeof expectedTotal !== 'number' || !Number.isInteger(expectedTotal)) return fail('缺少確認金額')
            const r = await prisma.$transaction(async (tx) => {
                await guardMoney(tx)
                const result = await checkoutBoxOrder(tx, { saleId: sale.id, shopId, userId: order.userId, expectedTotal })
                if ('error' in result) return result
                await log(tx, 'BOX_CHECKOUT', { qty: result.qty, total: result.total, byAdmin: true })
                return result
            })
            if ('error' in r) return NextResponse.json({ success: false, error: r.error, code: r.code }, { status: r.status })
            message = `已代結帳：${r.qty} 盒 $${r.total.toLocaleString()}`
        } else if (action === 'confirmPaid' || action === 'cancelPaid') {
            await prisma.$transaction(async (tx) => {
                await guardMoney(tx)
                await lockBox(tx, sale.id)
                const o = await tx.order.findUniqueOrThrow({ where: { id: orderId }, select: { checkedOutAt: true, paidConfirmedAt: true, checkoutTotal: true } })
                if (!o.checkedOutAt) throw new BoxConflict('還沒結帳')
                if (action === 'confirmPaid') {
                    if (o.paidConfirmedAt) throw new BoxConflict('已經確認收款了')
                    await tx.order.update({ where: { id: orderId }, data: { paidConfirmedAt: new Date(), paidConfirmedBy: auth.user.id } })
                    await log(tx, 'PAYMENT_CONFIRM', { total: o.checkoutTotal ?? 0, box: true })
                } else {
                    if (!o.paidConfirmedAt) throw new BoxConflict('還沒確認收款')
                    await tx.order.update({ where: { id: orderId }, data: { paidConfirmedAt: null, paidConfirmedBy: null } })
                    await log(tx, 'PAYMENT_CANCEL', { total: o.checkoutTotal ?? 0, box: true })
                }
            })
            message = action === 'confirmPaid' ? '已確認收款' : '已取消收款確認'
        } else if (action === 'deliver' || action === 'undeliver') {
            await prisma.$transaction(async (tx) => {
                await lockBox(tx, sale.id)
                const allocated = await tx.boxTicket.count({ where: { orderId, status: 'ACTIVE', isAllocated: true } })
                if (action === 'deliver' && allocated === 0) throw new BoxConflict('沒有配到的盒子')
                await tx.order.update({ where: { id: orderId }, data: { deliveredAt: action === 'deliver' ? new Date() : null } })
                await log(tx, action === 'deliver' ? 'BOX_DELIVER' : 'BOX_DELIVER_CANCEL', { allocated })
            })
            message = action === 'deliver' ? '已標記交盒' : '已取消交盒'
        } else {
            return fail('參數錯誤')
        }
        revalidateBox(code)
        return NextResponse.json({ success: true, message, ...(await loadAdminBoxView(auth.user, shopId, code)) })
    } catch (error) {
        if (error instanceof BoxConflict) return fail(error.message, error.status)
        if (error instanceof PrivateDenied) return fail(error.message, 403)
        return fail(serverErrorMessage(error), 500)
    }
}
