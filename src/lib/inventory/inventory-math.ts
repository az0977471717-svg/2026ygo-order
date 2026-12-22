// 一份庫存的計算（純函式，有單元測試；資料由 lib/inventory 從資料庫讀出來再交給這裡）
//
// 一個品項只有一份庫存，三個出口：預購（配卡）、露天（撥出）、群內現貨（群友買走）
// - 預購剩卡（leftover）：照 lib/order/leftover 的算法（開出 − 已配 − 留給排隊），已扣掉群內現貨加購
// - 手上現貨（onHand）：不是預購開出的卡，累計進貨；記露天賣出不扣這個
// - 在露天（ruten）：撥給露天、還沒賣也沒撥回
// - 露天已賣（sold）：累計
// - 群內現貨已賣（shop）：群內現貨販售（kind = SHOP）裡有效的明細張數；店長代為退卡就回到還能賣
//
// 還能賣 ＝ 預購剩卡 ＋ 手上現貨 − 在露天 − 露天已賣 − 群內現貨已賣
// 用掉的（out）＝ 在露天 ＋ 露天已賣 ＋ 群內現貨已賣；先用手上現貨，不夠才用到預購剩卡：用掉的預購剩卡 ＝ max(0, out − 手上現貨)

import { MAX_STOCK_QTY } from '@/lib/sale/sale-input'

export type Stock = { leftover: number; onHand: number; ruten: number; sold: number; shop: number }

// 從庫存拿走的：撥給露天、露天賣掉、群內現貨賣掉
export const used = (s: Stock) => s.ruten + s.sold + s.shop

export const available = (s: Stock) => s.leftover + s.onHand - used(s)

// 露天與群內現貨用掉的預購剩卡：遞補、預購的現貨加購都要扣掉這幾張（已經撥給露天、群友買走的卡不能再給別人）
export const leftoverUsed = (s: Stock) => Math.max(0, used(s) - s.onHand)

// 第 1 步群內現貨加購（只賣預購剩卡）最多能買幾張：不超過預購剩卡，也不超過還能賣
// （等同預購剩卡扣掉露天用掉的那幾張）
export const groupBuyable = (s: Stock) => Math.max(0, Math.min(s.leftover, available(s)))

// 扣減手上現貨最多幾張：手上現貨與還能賣都不能變負數
export const maxDeduct = (s: Stock) => Math.max(0, Math.min(s.onHand, available(s)))

// 最多能撥給露天幾張：預購剩卡要等公布配卡、價格定版才能撥（露天價從群友價算，定版前還會變），沒定版時只能撥手上現貨那部分
export const allotLimit = (s: Stock, leftoverUsable = true) =>
    Math.max(0, leftoverUsable ? available(s) : Math.min(available(s), s.onHand - used(s)))

// 庫存操作
// - allot：撥給露天（導出 CSV 或追加撥出）；最多撥還能賣的張數
// - return：撥回；撥回到 0 時清掉導出標記（下載後沒真的上傳、或露天下架了）
// - sold：記露天賣出；最多在露天的張數
// - unsell：更正露天已賣（記錯了），張數回到在露天
// - restock / deduct：手上現貨補貨 / 扣減
export type InventoryOp = { kind: 'allot' | 'return' | 'sold' | 'unsell' | 'restock' | 'deduct'; qty: number }

export type OpPlan =
    // clearExported：在露天變成 0（全部撥回、或露天賣光已自動下架），清掉導出標記，下次可以再導出 CSV
    // markExported：更正已賣把卡退回在露天（賣場其實還在），導出標記沒有的話補上
    | { ok: true; next: Pick<Stock, 'onHand' | 'ruten' | 'sold'>; clearExported: boolean; markExported: boolean }
    | { ok: false; error: string }

// pending：品項在還沒公布配卡的單卡預購裡（預購優先：不能撥給露天）
// leftoverUsable：預購剩卡能不能撥給露天（公布配卡、價格定版後才可以；沒有預購的品項不影響）
export function planInventoryOp(
    s: Stock,
    op: InventoryOp,
    { pending = false, leftoverUsable = true }: { pending?: boolean; leftoverUsable?: boolean } = {}
): OpPlan {
    const { qty } = op
    if (!Number.isInteger(qty) || qty < 1 || qty > MAX_STOCK_QTY) return { ok: false, error: `張數需為 1 ~ ${MAX_STOCK_QTY} 的整數` }
    const fail = (error: string): OpPlan => ({ ok: false, error })
    const next = { onHand: s.onHand, ruten: s.ruten, sold: s.sold }
    switch (op.kind) {
        case 'allot':
            if (pending) return fail('這張卡在還沒公布配卡的預購裡，公布配卡後才能撥給露天')
            if (qty > allotLimit(s, leftoverUsable)) {
                return fail(`最多只能撥 ${allotLimit(s, leftoverUsable)} 張${leftoverUsable ? '' : '（預購剩卡要等價格定版才能撥）'}`)
            }
            next.ruten += qty
            break
        case 'return':
            if (qty > s.ruten) return fail(`在露天只有 ${s.ruten} 張`)
            next.ruten -= qty
            break
        case 'sold':
            if (qty > s.ruten) return fail(`在露天只有 ${s.ruten} 張`)
            next.ruten -= qty
            next.sold += qty
            break
        case 'unsell':
            if (qty > s.sold) return fail(`露天已賣只有 ${s.sold} 張`)
            next.sold -= qty
            next.ruten += qty
            break
        case 'restock':
            if (s.onHand + qty > MAX_STOCK_QTY) return fail(`手上現貨最多 ${MAX_STOCK_QTY} 張`)
            next.onHand += qty
            break
        case 'deduct':
            if (qty > maxDeduct(s)) return fail(`最多只能扣 ${maxDeduct(s)} 張（手上現貨與還能賣都不能小於 0）`)
            next.onHand -= qty
            break
    }
    return {
        ok: true,
        next,
        clearExported: (op.kind === 'return' || op.kind === 'sold') && next.ruten === 0,
        markExported: op.kind === 'unsell',
    }
}
