// 群友「我的訂單」（單一卡盒）的規則：能不能取消、申請退卡、結帳，與補結帳的判斷
// 前台頁面使用；此檔不可 import prisma（伺服器端的 API 另外檢查同樣的條件）
//
// - 截單前：可直接取消
// - 截單後到公布配卡前（店長配卡中）：不能取消、不能申請退卡，訂單不會變動（截單後也不能再下單）
// - 配卡公布後：配到的卡申請退卡，管理員核准後生效；可結帳，結帳後金額鎖定，不能再退卡
//   結帳後又買剩卡：原本的結帳不變，新買的剩卡要「補結帳」，另外記一筆補繳
// - 已結團（封存）：只能結帳，不能取消、申請或撤回退卡
// - 退卡申請期限：價格定版當天 23:59（lib/returns/return-deadline）；過了只能請管理員代為退卡，已送出的申請仍可撤回
// - 價格定版前顯示「預估」且不能結帳
// - 取消 / 退卡一次選張數；同一張卡有多個號碼牌時，先處理排在最後面的號碼牌

import { canPlayerCancelTicket, getBoxPhase, isPreorderOpen } from '../box/box-status'
import { computeBill } from './bill'
import { cardName } from '../box/display-name'
import { isReturnClosed, returnDeadline } from '../returns/return-deadline'

export type OrderTicket = {
    id: number
    skuId: number
    ticketNo: number
    isAllocated: boolean
    unitPriceSnapshot: number | null
    createdAt: string
    returnRequestedAt: string | null
    sku: {
        id: number
        rarity: string
        referencePrice: number | null
        pulledQty: number | null
        card: { cardNumber: string; name: string; nameZh: string | null }
    }
}

export type OrderBox = {
    code: string
    name: string
    itemMode?: boolean // 周邊：不顯示代號
    status: string
    openAt: string
    closeAt: string
    allocatedAt: string | null
    pricesLockedAt: string | null
    leftoverClosedAt?: string | null
}

export function orderRules({
    box,
    tickets,
    approved,
    checkedOut,
    now = new Date(),
}: {
    box: OrderBox
    tickets: OrderTicket[]
    approved: boolean // 會員已審核通過
    checkedOut: boolean // 這張訂單已結帳過
    now?: Date
}) {
    const isPreorder = isPreorderOpen(box, now)
    const isPublished = !!box.allocatedAt
    // 已截單、店長配卡中（還沒公布）：不能取消、不能申請退卡
    const isAllocating = getBoxPhase(box, now) === 'CLOSED'
    const isArchived = box.status === 'ARCHIVED'
    // 價格定版後才是正式價格；定版前都是預估
    const isLocked = !!box.pricesLockedAt
    // 退卡申請期限（定版當天 23:59）
    const deadline = returnDeadline(box.pricesLockedAt)
    const returnClosed = isReturnClosed(box, now)

    const canCancel = (t: OrderTicket) => approved && !t.isAllocated && canPlayerCancelTicket(t, box, now)
    // 可申請退卡：配卡公布後、配到的卡、未過期限、非定版後買的剩卡、未結帳、沒有審核中（截單到公布之間不能申請，店長配卡時訂單不會變動）
    const isPostLockLeftover = (t: OrderTicket) => !!box.pricesLockedAt && new Date(t.createdAt) >= new Date(box.pricesLockedAt)
    const canReturn = (t: OrderTicket) =>
        approved && !isArchived && isPublished && t.isAllocated && !isPostLockLeftover(t) && !returnClosed && !checkedOut && !t.returnRequestedAt

    // 配到的卡總額：已結帳的卡用鎖定單價，其餘用目前定價
    const bill = computeBill(tickets, isPublished)
    // 這次要結帳的卡：配到、還沒鎖定單價的（第一次結帳是全部；結帳後又買的剩卡要「補結帳」）
    const payBill = computeBill(isPublished ? tickets.filter((t) => t.isAllocated && t.unitPriceSnapshot === null) : [], true)
    const supplement = checkedOut && payBill.totalQty > 0
    // 只算配到的卡（與結帳 API 一致）
    const pendingReturnCount = tickets.filter((t) => t.isAllocated && t.returnRequestedAt).length

    // 結帳條件：配卡已公布、價格已定版、要結帳的卡全部已定價、沒有審核中的退卡申請；回傳不能結帳的原因
    const checkoutBlocker = !isPublished
        ? ''
        : !isLocked
          ? '店長還在定價，定版後才能結帳（目前金額為預估）。'
          : payBill.unpricedQty > 0
            ? `還有 ${payBill.unpricedQty} 張卡尚未定價，店長定價後才能結帳。`
            : pendingReturnCount > 0
              ? '有退卡申請審核中，審核完成或撤回後才能結帳。'
              : ''
    // 顯示結帳按鈕：還沒結帳，或結帳後有待補結帳的剩卡
    const showCheckout = isPublished && approved && (!checkedOut || supplement)
    const canCheckout = showCheckout && payBill.totalQty > 0 && !checkoutBlocker

    return {
        isPreorder,
        isPublished,
        isAllocating,
        isArchived,
        isLocked,
        returnDeadline: deadline,
        returnClosed,
        canCancel,
        canReturn,
        bill,
        payBill,
        supplement,
        pendingReturnCount,
        checkoutBlocker,
        showCheckout,
        canCheckout,
    }
}

// 定版後「我的訂單」頂端的提示要顯示哪一種；null = 不顯示
// - early：公布配卡前就定版（店長提前定版），還不能結帳，但退卡期限已經開始算
// - closed：已過退卡申請期限，請盡快結帳
// - returnable：還有可以申請（或審核中）的退卡，提醒期限
// - checkout：沒有可退的卡（例如都是定版後買的剩卡），請確認金額結帳
// 未核准的會員看不到訂單操作，不顯示
export type LockNotice = 'early' | 'closed' | 'returnable' | 'checkout' | null
export function lockNotice(p: {
    locked: boolean
    isPublished: boolean
    approved: boolean
    checkedOut: boolean
    isArchived: boolean
    totalQty: number
    returnClosed: boolean
    hasReturnableOrPending: boolean
}): LockNotice {
    if (!p.locked || !p.approved || p.checkedOut || p.isArchived || p.totalQty === 0) return null
    if (!p.isPublished) return 'early'
    if (p.returnClosed) return 'closed'
    return p.hasReturnableOrPending ? 'returnable' : 'checkout'
}

export type SkuGroup = { skuId: number; cardNumber: string; name: string; rarity: string; pulledQty: number | null; tickets: OrderTicket[] }

// 依品項分組，依卡號排序，同卡號依品項建立順序（與費用明細一致）
export function groupBySku(tickets: OrderTicket[]): SkuGroup[] {
    const map = new Map<number, SkuGroup>()
    for (const t of tickets) {
        const g: SkuGroup = map.get(t.skuId) ?? {
            skuId: t.skuId,
            cardNumber: t.sku.card.cardNumber,
            name: cardName(t.sku.card),
            rarity: t.sku.rarity,
            pulledQty: t.sku.pulledQty,
            tickets: [],
        }
        g.tickets.push(t)
        map.set(t.skuId, g)
    }
    return [...map.values()].sort((a, b) => a.cardNumber.localeCompare(b.cardNumber) || a.skuId - b.skuId)
}

// 退卡為什麼是立即生效 / 需要管理員審核（顯示在選張數面板，說明頁也有同樣的說明）
// - 立即生效（mode cancel）：截單前還在收單
// - 需審核（mode return）：公布後配到的卡退回會遞補給別人或變剩卡（截單到公布之間不能申請）
export function returnReason(mode: 'cancel' | 'return', { isPreorder, isPublished }: { isPreorder: boolean; isPublished: boolean }) {
    if (mode === 'cancel') {
        return isPreorder ? '截單前還在收單，退卡不影響其他人，立即生效。' : '已截單，不能自己取消。'
    }
    return isPublished
        ? '這張卡已經配給你，退回會遞補給排在後面的群友或變成現貨，需要店長處理。'
        : '店長正在開盒配卡，公布配卡後才能申請退卡。'
}

// 「公布後調低開出張數」的原因只給受影響的群友看：這個品項至少有一張沒配到的
// （調低張數不會收回已配到的卡，只會減少剩卡與遞補機會；之後重新公布而失去的卡也會變成沒配到，一樣看得到）
// 這個品項全部都配到的群友不受影響，不顯示
export function qtyNoticeSkuIds(tickets: { skuId: number; isAllocated: boolean }[]) {
    return [...new Set(tickets.filter((t) => !t.isAllocated).map((t) => t.skuId))]
}

// 要處理的號碼牌：符合條件的，排在越後面的越先處理，取 qty 張
export function pickLatest(tickets: OrderTicket[], allowed: (t: OrderTicket) => boolean, qty: number) {
    return tickets
        .filter(allowed)
        .sort((a, b) => b.ticketNo - a.ticketNo || b.id - a.id)
        .slice(0, qty)
}

// 一行的價格：單價一致時有 unit（「單價 × 張數」），有不同的鎖定單價時 unit 為 undefined（只顯示小計）
export function priceInfo(billed: OrderTicket[]) {
    const prices = billed.map((t) => t.unitPriceSnapshot ?? t.sku.referencePrice)
    const unpriced = prices.filter((p) => p === null).length
    const subtotal = prices.reduce((sum: number, p) => sum + (p ?? 0), 0)
    const uniform = prices.every((p) => p === prices[0])
    return { unpriced, subtotal, unit: uniform ? prices[0] : undefined }
}
