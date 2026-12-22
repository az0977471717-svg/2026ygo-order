import { getCurrentShopId, shopSaleWhere } from '@/lib/core/shop'
import { NextResponse } from 'next/server'
import { prisma } from '@/lib/core/prisma'
import { requireStaff } from '@/lib/core/current-user'
import { isAdmin } from '@/lib/core/roles'
import { BoxConflict } from '@/lib/core/box-lock'
import { serverErrorMessage } from '@/lib/core/api-error'
import { checkoutInTx } from '@/lib/order/checkout'

// 確認收款（帳單頁「依玩家」）：系統不經手金流，只記錄店長／助手確認收到群友結帳的金額（orders.checkout_total）
// 補結帳的剩卡另外記成補收（order_adjustments），在財務頁確認，不在這裡
// body:
// - { action: 'confirm', userIds: string[] }：確認收款（只限已結帳、還沒確認的；其餘略過）。管理員、助手都可以
// - { action: 'checkout', userId, expectedTotal }：代結帳並確認收款（群友沒上系統、現場付款）；結帳規則與群友自己結帳相同（lib/order/checkout）
// - { action: 'cancel', userId }：取消收款（按錯時用）；只有管理員可以
// 每位群友記一筆操作紀錄（PAYMENT_CONFIRM / PAYMENT_CANCEL；代結帳另有 ORDER_CHECKOUT byAdmin）

const MAX_USERS = 500

export async function POST(request: Request, { params }: { params: Promise<{ code: string }> }) {
    try {
        const auth = await requireStaff()
        if ('error' in auth) return auth.error
        const body = await request.json().catch(() => ({}))
        const action = body?.action

        const sale = await prisma.sale.findFirst({ where: await shopSaleWhere((await params).code), select: { id: true, boxId: true } })
        if (!sale) return NextResponse.json({ success: false, error: '找不到此卡盒' }, { status: 404 })
        const shopId = await getCurrentShopId()
        const log = (tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0], userId: string, actionType: string, val: object) =>
            tx.auditLog.create({
                data: { shopId, boxId: sale.boxId, saleId: sale.id, actorUserId: auth.user.id, targetUserId: userId, actionType, afterVal: val },
            })

        if (action === 'confirm') {
            const userIds: string[] = Array.isArray(body?.userIds) ? [...new Set<string>(body.userIds.filter((u: unknown) => typeof u === 'string'))] : []
            if (userIds.length === 0) return NextResponse.json({ success: false, error: '請選擇群友' }, { status: 400 })
            if (userIds.length > MAX_USERS) return NextResponse.json({ success: false, error: `一次最多 ${MAX_USERS} 位` }, { status: 400 })
            const confirmed = await prisma.$transaction(async (tx) => {
                const orders = await tx.order.findMany({
                    where: { saleId: sale.id, userId: { in: userIds }, checkedOutAt: { not: null }, paidConfirmedAt: null },
                    select: { id: true, userId: true, checkoutTotal: true },
                })
                const now = new Date()
                // 條件更新：兩人同時按只會記一次
                const done: typeof orders = []
                for (const o of orders) {
                    const r = await tx.order.updateMany({
                        where: { id: o.id, paidConfirmedAt: null },
                        data: { paidConfirmedAt: now, paidConfirmedBy: auth.user.id },
                    })
                    if (r.count === 1) {
                        done.push(o)
                        await log(tx, o.userId, 'PAYMENT_CONFIRM', { total: o.checkoutTotal ?? 0 })
                    }
                }
                return done
            })
            const skipped = userIds.length - confirmed.length
            const total = confirmed.reduce((s, o) => s + (o.checkoutTotal ?? 0), 0)
            return NextResponse.json({
                success: true,
                confirmed: confirmed.length,
                message:
                    `已確認收款 ${confirmed.length} 位，共 $${total.toLocaleString('zh-TW')}。` +
                    (skipped > 0 ? `\n略過 ${skipped} 位（還沒結帳或已經確認過）。` : ''),
            })
        }

        const userId = typeof body?.userId === 'string' ? body.userId : ''
        if (!userId) return NextResponse.json({ success: false, error: '請選擇群友' }, { status: 400 })

        if (action === 'checkout') {
            const expectedTotal = Number(body?.expectedTotal)
            if (!Number.isInteger(expectedTotal)) return NextResponse.json({ success: false, error: '缺少確認金額' }, { status: 400 })
            const member = await prisma.shopMember.findUnique({ where: { shopId_userId: { shopId: auth.user.shopId, userId } }, select: { status: true } })
            if (!member) return NextResponse.json({ success: false, error: '找不到此會員' }, { status: 404 })
            if (member.status === 'DISABLED') return NextResponse.json({ success: false, error: '這位會員已停用，不能代結帳' }, { status: 409 })
            const result = await prisma.$transaction(async (tx) => {
                const r = await checkoutInTx(tx, sale, userId, auth.user.id, expectedTotal, true)
                if ('error' in r) return r
                // 已結帳過的在 checkoutInTx 就擋下（byAdmin）；這裡是保險
                if (r.supplement) throw new BoxConflict('這位群友已經結帳過了；結帳後買的現貨請到財務頁確認補收')
                await tx.order.update({ where: { id: r.orderId }, data: { paidConfirmedAt: new Date(), paidConfirmedBy: auth.user.id } })
                await log(tx, userId, 'PAYMENT_CONFIRM', { total: r.total, withCheckout: true })
                return r
            })
            if ('error' in result) return NextResponse.json({ success: false, error: result.error, code: result.code }, { status: result.status })
            return NextResponse.json({ success: true, message: `已代結帳並確認收款 $${result.total.toLocaleString('zh-TW')}。` })
        }

        if (action === 'cancel') {
            if (!isAdmin(auth.user)) return NextResponse.json({ success: false, error: '只有管理員可以取消收款' }, { status: 403 })
            const ok = await prisma.$transaction(async (tx) => {
                const o = await tx.order.findUnique({
                    where: { saleId_userId_round: { saleId: sale.id, userId, round: 1 } },
                    select: { id: true, paidConfirmedAt: true, paidConfirmedBy: true, checkoutTotal: true },
                })
                if (!o?.paidConfirmedAt) return false
                // 條件更新：兩人同時取消（或連點）只會記一次
                const r = await tx.order.updateMany({
                    where: { id: o.id, paidConfirmedAt: { not: null } },
                    data: { paidConfirmedAt: null, paidConfirmedBy: null },
                })
                if (r.count === 0) return false
                await log(tx, userId, 'PAYMENT_CANCEL', { total: o.checkoutTotal ?? 0, confirmedAt: o.paidConfirmedAt, confirmedBy: o.paidConfirmedBy })
                return true
            })
            if (!ok) return NextResponse.json({ success: false, error: '這位群友還沒有確認收款' }, { status: 409 })
            return NextResponse.json({ success: true, message: '已取消收款，這位群友回到「待店長確認」。' })
        }

        return NextResponse.json({ success: false, error: '不支援的操作' }, { status: 400 })
    } catch (error) {
        if (error instanceof BoxConflict) return NextResponse.json({ success: false, error: error.message }, { status: error.status })
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}
