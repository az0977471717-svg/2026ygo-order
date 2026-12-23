import 'server-only'

import type { Prisma, PrismaClient } from '@/generated/prisma/client'
import { isAdmin } from '@/lib/core/roles'
import { UserFacingError } from '@/lib/core/user-facing-error'
import { effectiveUnitPrice, hasPrivatePricing, type PrivateTerm } from './box-preorder-rules'

// 整盒預購的機密資料：成本價（sale_private）、會員專屬折扣（member_private_terms）、訂單單價覆寫（order_private）
// 只有這支檔案讀寫這三張表（其他地方不要直接查，免得被 include / select 一起帶進助手或群友的回應）
// - 讀取原始設定、修改：一律先確認是已核准的管理員（assertAdmin），不是就丟 PrivateDenied（API 回 403）
// - 算單價（unitPricesFor）：伺服器內部用，只回每張訂單的最終單價與「有沒有專屬設定」，不回原始設定；
//   誰看得到這個數字由呼叫端決定（群友只拿自己的、助手看不到 hasPrivate 的訂單金額）

type Db = PrismaClient | Prisma.TransactionClient
type Actor = { role: string; status: string }

export class PrivateDenied extends UserFacingError {
    status = 403 as const
    constructor(message = '只有管理員可以看與修改成本價、專屬價') {
        super(message)
    }
}

function assertAdmin(actor: Actor) {
    if (!isAdmin(actor)) throw new PrivateDenied()
}

// ---------- 伺服器內部：算單價 ----------

export type UnitPrice = { price: number; special: boolean; hasPrivate: boolean }

// orders：這次販售的訂單（id、下單者）；groupPrice：目前的團購每盒價
// 回傳 訂單 id → 有效單價、是否跟團購價不同、是否有專屬設定（有就算價錢一樣，助手也看不到金額）
export async function unitPricesFor(db: Db, p: { saleId: number; shopId: string; groupPrice: number; orders: { id: number; userId: string }[] }) {
    const map = new Map<number, UnitPrice>()
    if (p.orders.length === 0) return map
    const [sale, terms, overrides] = await Promise.all([
        db.salePrivate.findUnique({ where: { saleId: p.saleId }, select: { costPrice: true } }),
        db.memberPrivateTerm.findMany({
            where: { shopId: p.shopId, userId: { in: [...new Set(p.orders.map((o) => o.userId))] } },
            select: { userId: true, discountType: true, discountVal: true },
        }),
        db.orderPrivate.findMany({ where: { orderId: { in: p.orders.map((o) => o.id) } }, select: { orderId: true, unitPriceOverride: true } }),
    ])
    const termOf = new Map<string, PrivateTerm>(terms.map((t) => [t.userId, { discountType: t.discountType, discountVal: t.discountVal }]))
    const overrideOf = new Map(overrides.map((o) => [o.orderId, o.unitPriceOverride]))
    for (const o of p.orders) {
        const term = termOf.get(o.userId) ?? null
        const override = overrideOf.get(o.id) ?? null
        const r = effectiveUnitPrice({ groupPrice: p.groupPrice, term, costPrice: sale?.costPrice ?? null, override })
        map.set(o.id, { ...r, hasPrivate: hasPrivatePricing(term, override) })
    }
    return map
}

// 刪除、清除會員時連帶刪除（不回傳資料，不用檢查身分；呼叫端本身只有管理員能用）
export async function deleteMemberTerms(db: Db, userIds: string[]) {
    if (userIds.length > 0) await db.memberPrivateTerm.deleteMany({ where: { userId: { in: userIds } } })
}

// ---------- 管理員：讀取與修改原始設定 ----------

export async function getCostPrice(actor: Actor, db: Db, saleId: number): Promise<number | null> {
    assertAdmin(actor)
    return (await db.salePrivate.findUnique({ where: { saleId }, select: { costPrice: true } }))?.costPrice ?? null
}

export async function setCostPrice(actor: Actor, db: Db, saleId: number, costPrice: number | null) {
    assertAdmin(actor)
    await db.salePrivate.upsert({ where: { saleId }, create: { saleId, costPrice }, update: { costPrice } })
}

export async function getOverrides(actor: Actor, db: Db, orderIds: number[]) {
    assertAdmin(actor)
    const rows = orderIds.length === 0 ? [] : await db.orderPrivate.findMany({ where: { orderId: { in: orderIds } }, select: { orderId: true, unitPriceOverride: true, note: true } })
    return new Map(rows.map((r) => [r.orderId, { override: r.unitPriceOverride, note: r.note }]))
}

export async function getOverride(actor: Actor, db: Db, orderId: number): Promise<number | null> {
    assertAdmin(actor)
    return (await db.orderPrivate.findUnique({ where: { orderId }, select: { unitPriceOverride: true } }))?.unitPriceOverride ?? null
}

export async function setOverride(actor: Actor, db: Db, orderId: number, price: number | null, note: string | null) {
    assertAdmin(actor)
    if (price === null) await db.orderPrivate.deleteMany({ where: { orderId } })
    else await db.orderPrivate.upsert({ where: { orderId }, create: { orderId, unitPriceOverride: price, note }, update: { unitPriceOverride: price, note } })
}

export type MemberTerm = PrivateTerm & { note: string | null }

export async function getMemberTerms(actor: Actor, db: Db, shopId: string, userIds?: string[]) {
    assertAdmin(actor)
    const rows = await db.memberPrivateTerm.findMany({
        where: { shopId, ...(userIds ? { userId: { in: userIds } } : {}) },
        select: { userId: true, discountType: true, discountVal: true, note: true },
    })
    return new Map<string, MemberTerm>(rows.map((r) => [r.userId, { discountType: r.discountType, discountVal: r.discountVal, note: r.note }]))
}

export async function setMemberTerm(actor: Actor, db: Db, shopId: string, userId: string, term: PrivateTerm | null, note: string | null) {
    assertAdmin(actor)
    if (!term) {
        await db.memberPrivateTerm.deleteMany({ where: { shopId, userId } })
        return
    }
    const data = { discountType: term.discountType, discountVal: term.discountVal, note }
    await db.memberPrivateTerm.upsert({ where: { shopId_userId: { shopId, userId } }, create: { shopId, userId, ...data }, update: data })
}

// 店裡有沒有「成本價」會員（開團沒填成本價時提醒）
export async function hasCostMembers(actor: Actor, db: Db, shopId: string) {
    assertAdmin(actor)
    return (await db.memberPrivateTerm.count({ where: { shopId, discountType: 'COST' } })) > 0
}
