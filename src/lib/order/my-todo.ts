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

// kind：預購或群內現貨（一個群友在同一盒可以有好幾張群內現貨訂單，round 是第幾張）；
// 群內現貨的 box 時間是下單時間（/api/my/orders），待結帳的判斷跟預購共用
export type MyOrder = {
    kind?: 'PREORDER' | 'SHOP'
    orderId?: number
    round?: number
    deliveredAt?: string | null
    box: {
        code: string
        itemMode?: boolean // 周邊：不顯示代號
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
    unpricedQty?: number
    orderedQty?: number // 還有效的明細張數；0 = 卡已全部退回、只剩未結清的退款 / 補收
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

export const needsCheckout = (o: MyOrder) => {
    if (!o.box.pricesLockedAt || o.pendingReturns > 0 || (o.unpricedQty ?? 0) > 0) return false
    return o.checkedOutAt ? o.supplementQty > 0 : !!o.box.allocatedAt && (o.allocatedQty ?? 0) > 0
}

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
        // 群友要動手的卡盒數（待結帳或待補繳，同一盒只算一次；同一盒的預購與群內現貨訂單算一盒）
        actionBoxes: new Set(orders.filter((o) => needsCheckout(o) || o.openCharge > 0).map((o) => o.box.code)).size,
    }
}

// 每盒的進度標籤；tone 對應顏色：action 群友要動手、open 還能下單 / 修改、done 完成、wait 等管理員
export type ProgressTone = 'action' | 'open' | 'done' | 'wait'
export function orderProgress(o: MyOrder, now: Date = new Date()): { text: string; tone: ProgressTone } {
    // 卡已全部退回、還有未結清的帳（/api/my/orders 只列還有明細或還有未結清帳的訂單）
    if (o.orderedQty === 0) {
        if (o.openCharge > 0) return { text: '卡已全部退回・待補繳', tone: 'action' }
        if (o.openRefund > 0) return { text: '卡已全部退回・有一筆退款待確認', tone: 'wait' }
    }
    if (o.checkedOutAt && o.supplementQty > 0) {
        return o.box.pricesLockedAt && (o.unpricedQty ?? 0) === 0
            ? { text: '現貨待補結帳', tone: 'action' }
            : { text: '現貨等待定價', tone: 'wait' }
    }
    if (o.checkedOutAt) return { text: o.kind === 'SHOP' && o.deliveredAt ? '已結帳・已交卡' : '已結帳', tone: 'done' }
    if (o.kind === 'SHOP') return (o.orderedQty ?? 0) > 0 ? { text: '待結帳', tone: 'action' } : { text: '卡已全部退回', tone: 'done' }
    if (o.box.allocatedAt) {
        if (o.allocatedQty === 0) return { text: '沒有配到卡', tone: 'wait' }
        if (o.pendingReturns > 0) return { text: '退卡審核中', tone: 'wait' }
        return o.box.pricesLockedAt && (o.unpricedQty ?? 0) === 0 ? { text: '待結帳', tone: 'action' } : { text: '等待定價', tone: 'wait' }
    }
    // 沒公布配卡就封存（這次預購不開了）：不是「等待配卡」
    if (o.box.status === 'ARCHIVED') return { text: '已結束', tone: 'done' }
    const phase = getBoxPhase(o.box, now)
    if (phase === 'OPEN') return { text: '預購中・可修改', tone: 'open' }
    if (phase === 'CLOSED') return { text: '已截單・店長配卡中', tone: 'wait' }
    return { text: '等待配卡', tone: 'wait' }
}

// 預購中還能自己取消或加訂；截單後只能查看、結帳、（公布配卡後）申請退卡
export function canEditOrder(o: MyOrder, now: Date = new Date()) {
    return getBoxPhase(o.box, now) === 'OPEN'
}

// 大廳卡盒卡片上「我的狀態」那一行：講現在要做什麼；tone 同 orderProgress（action 橘色＝要動手），
// link：右邊連結文字（都連到這盒的「我的訂單」頁）
export function lobbyStatus(o: MyOrderRow, now: Date = new Date()): { text: string; tone: ProgressTone; link: string } {
    if (o.checkedOutAt && o.supplementQty > 0) {
        return o.box.pricesLockedAt && o.unpricedQty === 0
            ? { text: '現貨待補結帳', tone: 'action', link: '去補結帳 →' }
            : { text: '現貨等店長定價', tone: 'wait', link: '查看 →' }
    }
    if (o.checkedOutAt) {
        if (o.openCharge > 0) {
            return { text: `待補繳 $${o.openCharge.toLocaleString('zh-TW')}`, tone: 'action', link: '查看 →' }
        }
        if (o.openRefund > 0) {
            return { text: `待退款 $${o.openRefund.toLocaleString('zh-TW')}`, tone: 'wait', link: '查看 →' }
        }
        return { text: '✅ 已結帳', tone: 'done', link: '查看 →' }
    }
    if (o.kind === 'SHOP') return { text: `現貨 ${o.orderedQty} 張・待結帳`, tone: 'action', link: '去結帳 →' }
    if (o.box.allocatedAt) {
        const got = o.allocatedQty ?? 0
        if (got === 0) return { text: '這盒沒有配到卡', tone: 'wait', link: '查看 →' }
        if (o.pendingReturns > 0) return { text: `配到 ${got} 張・退卡審核中 ${o.pendingReturns} 張`, tone: 'wait', link: '查看 →' }
        if (o.box.pricesLockedAt && o.unpricedQty === 0) return { text: `配到 ${got} 張・待結帳`, tone: 'action', link: '去結帳 →' }
        return { text: `配到 ${got} 張・等店長定價`, tone: 'wait', link: '查看 →' }
    }
    if (getBoxPhase(o.box, now) === 'OPEN') return { text: `已訂 ${o.orderedQty} 張・截單前可修改`, tone: 'open', link: '修改 →' }
    return { text: `已訂 ${o.orderedQty} 張・等店長公布配卡`, tone: 'wait', link: '查看 →' }
}
