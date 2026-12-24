import 'server-only'

import { prisma } from '@/lib/core/prisma'
import { isAdmin } from '@/lib/core/roles'
import { memberDisplayName } from '@/lib/box/display-name'
import { userNameSelect } from '@/lib/core/shop'
import { BOX_PREORDER, boxPhase, nextTier, type BoxPhase, type Tier, isAdminOnlyOrder } from './box-preorder-rules'
import { boxSaleSelect, currentGroupPrice, groupTotal, tiersOf } from './box-preorder'
import { getCostPrice, getMemberTerms, getOverrides, hasCostMembers, unitPricesFor, type MemberTerm } from './private'

// 後台整盒預購管理頁的資料（GET /api/admin/boxes/[code]/box-preorder）
// 隱私：成本價、會員折扣、覆寫只給管理員；助手看不到「有專屬設定」訂單的單價與金額（adminOnly = true，畫面寫「由管理員收款」）

export type AdminBoxOrder = {
    orderId: number
    userId: string
    name: string
    disabled: boolean
    qty: number // 有效喊盒數
    allocated: number // 配到盒數
    ticketNos: number[]
    checkedOutAt: string | null
    paidConfirmedAt: string | null
    deliveredAt: string | null
    adminOnly: boolean // 有專屬設定：助手看不到金額、不能確認收款
    unitPrice: number | null // 看不到時為 null
    total: number | null // 結帳金額，沒結帳是預估（配到盒數 × 單價；公布前用喊盒數）
    override?: number | null // 以下只有管理員
    term?: MemberTerm | null
}

export type AdminBoxTicket = { id: number; ticketNo: number; name: string; disabled: boolean; isAllocated: boolean; checkedOut: boolean }

export type AdminBoxView = {
    box: { code: string; name: string; mode: string; coverImageUrl: string | null }
    isAdmin: boolean
    canStart: boolean
    sale: null | {
        id: number
        status: string
        phase: BoxPhase
        openAt: string | null
        closeAt: string | null
        allocatedAt: string | null
        basePrice: number
        tiers: Tier[]
        maxPerUser: number | null
        arrivedQty: number | null
        finalPrice: number | null
        total: number
        groupPrice: number
        next: (Tier & { need: number }) | null
        costPrice?: number | null // 只有管理員
    }
    orders: AdminBoxOrder[]
    tickets: AdminBoxTicket[]
    hasCostMembers?: boolean // 只有管理員：店裡有成本價會員（沒填成本價時提醒）
}

export const termLabel = (t: { discountType: string; discountVal: number | null }) =>
    t.discountType === 'COST' ? '成本價' : t.discountType === 'MINUS' ? `每盒折 $${(t.discountVal ?? 0).toLocaleString()}` : `少 ${t.discountVal ?? 0}%`

export async function loadAdminBoxView(actor: { role: string; status: string }, shopId: string, code: string): Promise<AdminBoxView | null> {
    const box = await prisma.box.findUnique({
        where: { shopId_code: { shopId, code } },
        select: { id: true, code: true, name: true, mode: true, coverImageUrl: true, sales: { where: { kind: BOX_PREORDER }, select: boxSaleSelect, take: 1 } },
    })
    if (!box) return null
    const admin = isAdmin(actor)
    const sale = box.sales[0] ?? null
    const base = { box: { code: box.code, name: box.name, mode: box.mode, coverImageUrl: box.coverImageUrl }, isAdmin: admin, canStart: box.mode === 'CATALOG' && !sale }
    if (!sale) return { ...base, sale: null, orders: [], tickets: [], ...(admin ? { hasCostMembers: await hasCostMembers(actor, prisma, shopId) } : {}) }

    const [total, orders] = await Promise.all([
        groupTotal(prisma, sale.id, shopId),
        prisma.order.findMany({
            where: { saleId: sale.id, boxTickets: { some: {} } },
            orderBy: { id: 'asc' },
            select: {
                id: true,
                userId: true,
                checkedOutAt: true,
                checkoutTotal: true,
                boxUnitPriceSnapshot: true,
                paidConfirmedAt: true,
                deliveredAt: true,
                user: { select: { ...userNameSelect(shopId), memberships: { where: { shopId }, select: { groupNickname: true, status: true } } } },
                boxTickets: { where: { status: 'ACTIVE' }, orderBy: [{ ticketNo: 'asc' }, { id: 'asc' }], select: { id: true, ticketNo: true, isAllocated: true } },
            },
        }),
    ])
    const groupPrice = currentGroupPrice(sale, total)
    const prices = await unitPricesFor(prisma, { saleId: sale.id, shopId, groupPrice, orders })
    const overrides = admin ? await getOverrides(actor, prisma, orders.map((o) => o.id)) : null
    const terms = admin ? await getMemberTerms(actor, prisma, shopId, orders.map((o) => o.userId)) : null
    const published = sale.allocatedAt !== null

    const rows: AdminBoxOrder[] = orders.map((o) => {
        const p = prices.get(o.id)!
        const allocated = o.boxTickets.filter((t) => t.isAllocated).length
        const unit = o.boxUnitPriceSnapshot ?? p.price
        const adminOnly = isAdminOnlyOrder(p.hasPrivate, o.boxUnitPriceSnapshot, groupPrice)
        const hidden = !admin && adminOnly
        const estimate = (published ? allocated : o.boxTickets.length) * unit
        return {
            orderId: o.id,
            userId: o.userId,
            name: memberDisplayName(o.user),
            disabled: o.user.memberships[0]?.status === 'DISABLED',
            qty: o.boxTickets.length,
            allocated,
            ticketNos: o.boxTickets.map((t) => t.ticketNo),
            checkedOutAt: o.checkedOutAt?.toISOString() ?? null,
            paidConfirmedAt: o.paidConfirmedAt?.toISOString() ?? null,
            deliveredAt: o.deliveredAt?.toISOString() ?? null,
            adminOnly,
            unitPrice: hidden ? null : unit,
            total: hidden ? null : (o.checkoutTotal ?? estimate),
            ...(admin ? { override: overrides!.get(o.id)?.override ?? null, term: terms!.get(o.userId) ?? null } : {}),
        }
    })
    const tickets: AdminBoxTicket[] = orders
        .flatMap((o) =>
            o.boxTickets.map((t) => ({
                id: t.id,
                ticketNo: t.ticketNo,
                name: memberDisplayName(o.user),
                disabled: o.user.memberships[0]?.status === 'DISABLED',
                isAllocated: t.isAllocated,
                checkedOut: o.checkedOutAt !== null,
            }))
        )
        .sort((a, b) => a.ticketNo - b.ticketNo || a.id - b.id)

    return {
        ...base,
        sale: {
            id: sale.id,
            status: sale.status,
            phase: boxPhase(sale),
            openAt: sale.openAt?.toISOString() ?? null,
            closeAt: sale.closeAt?.toISOString() ?? null,
            allocatedAt: sale.allocatedAt?.toISOString() ?? null,
            basePrice: sale.boxPrice ?? 0,
            tiers: tiersOf(sale),
            maxPerUser: sale.boxMaxPerUser,
            arrivedQty: sale.boxArrivedQty,
            finalPrice: sale.boxFinalPrice,
            total,
            groupPrice,
            next: published ? null : nextTier(total, sale.boxPrice ?? 0, tiersOf(sale)),
            ...(admin ? { costPrice: await getCostPrice(actor, prisma, sale.id) } : {}),
        },
        orders: rows,
        tickets,
        ...(admin ? { hasCostMembers: await hasCostMembers(actor, prisma, shopId) } : {}),
    }
}
