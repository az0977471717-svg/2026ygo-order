import type { Prisma } from '@/generated/prisma/client'

// 停用的會員不能拿到卡（停用一定是有重大事件）：
// - 公布配卡、遞補、剩卡排隊人數都跳過停用者（號碼牌保留，重新核准後恢復排隊）
// - 停用時一起退回還沒封存的盒子裡配到、還沒結帳的卡（lib/members/disable-member）
// - 封存前擋下「還有停用者配到的卡沒結帳」；封存後才停用的，催結帳不算他，財務頁另外列出

// 訂單的下單者在這家店沒被停用
export const activeBuyerWhere = (shopId: string): Prisma.OrderWhereInput => ({
    user: { memberships: { none: { shopId, status: 'DISABLED' } } },
})

// 訂單的下單者在這家店被停用
export const disabledBuyerWhere = (shopId: string): Prisma.OrderWhereInput => ({
    user: { memberships: { some: { shopId, status: 'DISABLED' } } },
})

// 只知道販售 id 時（配卡、遞補）：下單者在這次販售所屬的店沒被停用
export const activeBuyerInSaleWhere = (saleId: number): Prisma.OrderWhereInput => ({
    user: { memberships: { none: { status: 'DISABLED', shop: { boxes: { some: { sales: { some: { id: saleId } } } } } } } },
})

// 配到、還沒結帳的卡（結帳時才寫入單價）
export const UNPAID_ALLOCATED = { status: 'ACTIVE', isAllocated: true, unitPriceSnapshot: null } satisfies Prisma.OrderCardTicketWhereInput
