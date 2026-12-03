import { getBoxPhase } from '@/lib/box/box-status'

// 群友「我的訂單」頁的「要處理的事」與每盒的進度標籤（/api/my/orders 的資料）
// 此檔不可 import prisma，瀏覽器端使用
//
// 四格：
// - 待結帳：配到卡、已定版、還沒結帳的卡盒，或結帳後又買了剩卡要補結帳（群友要動手）
// - 待補繳：未結清的補收金額（群友要付）
// - 待退款：未結清的退款金額（等管理員退）
// - 退卡審核中：申請退卡、還沒審核的張數（等管理員審）
// 群友要動手的（待結帳、待補繳）才算進紅色數字（底部導覽「我的訂單」上的提醒）

export type MyOrder = {
    box: {
        code: string
        status: string
        openAt: string
        closeAt: string
        allocatedAt: string | null
        leftoverClosedAt?: string | null
        pricesLockedAt: string | null
    }
    checkedOutAt: string | null
    supplementQty: number
    allocatedQty: number | null
    openRefund: number
    openCharge: number
    pendingReturns: number
}

// /api/my/orders 回傳的一盒（畫面用到的欄位）
export type MyOrderRow = MyOrder & {
    box: MyOrder['box'] & { name: string }
    orderedQty: number
    ticketNos: number[]
    total: number
    unpricedQty: number
}

export type TodoKey = 'checkout' | 'charge' | 'refund' | 'returns'

export const needsCheckout = (o: MyOrder) =>
    o.checkedOutAt ? o.supplementQty > 0 : !!o.box.allocatedAt && (o.allocatedQty ?? 0) > 0 && !!o.box.pricesLockedAt

export function matchesTodo(o: MyOrder, key: TodoKey) {
    switch (key) {
        case 'checkout':
            return needsCheckout(o)
        case 'charge':
            return o.openCharge > 0
        case 'refund':
            return o.openRefund > 0
        case 'returns':
            return o.pendingReturns > 0
    }
}

export function summarizeTodo(orders: MyOrder[]) {
    return {
        checkout: orders.filter(needsCheckout).length, // 盒數
        charge: orders.reduce((s, o) => s + o.openCharge, 0), // 金額
        refund: orders.reduce((s, o) => s + o.openRefund, 0), // 金額
        returns: orders.reduce((s, o) => s + o.pendingReturns, 0), // 張數
        // 群友要動手的卡盒數（待結帳或待補繳，同一盒只算一次）
        actionBoxes: orders.filter((o) => needsCheckout(o) || o.openCharge > 0).length,
    }
}

// 每盒的進度標籤；tone 對應顏色：action 群友要動手、open 還能下單 / 修改、done 完成、wait 等管理員
export type ProgressTone = 'action' | 'open' | 'done' | 'wait'
export function orderProgress(o: MyOrder, now: Date = new Date()): { text: string; tone: ProgressTone } {
    if (o.checkedOutAt && o.supplementQty > 0) return { text: '剩卡待補結帳', tone: 'action' }
    if (o.checkedOutAt) return { text: '已結帳', tone: 'done' }
    if (o.box.allocatedAt) {
        if (o.allocatedQty === 0) return { text: '沒有配到卡', tone: 'wait' }
        return o.box.pricesLockedAt ? { text: '待結帳', tone: 'action' } : { text: '等待定價', tone: 'wait' }
    }
    const phase = getBoxPhase(o.box, now)
    if (phase === 'OPEN') return { text: '預購中・可修改', tone: 'open' }
    if (phase === 'ADDON') return { text: '已截單・可加購', tone: 'open' }
    return { text: '等待配卡', tone: 'wait' }
}

// 預購、截單後加購還能自己取消或加訂；之後只能查看、結帳、申請退卡
export function canEditOrder(o: MyOrder, now: Date = new Date()) {
    const phase = getBoxPhase(o.box, now)
    return phase === 'OPEN' || phase === 'ADDON'
}
