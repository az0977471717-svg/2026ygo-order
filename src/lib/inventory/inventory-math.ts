// 一份庫存的計算（純函式，有單元測試；資料由 lib/inventory 從資料庫讀出來再交給這裡）
//
// 共用池（2026-12 起）：群內與露天共用同一份「目前剩餘」，不再把張數切給露天
// - 預購剩卡（leftover）：照 lib/order/leftover 的算法（開出 − 已配 − 留給排隊）
// - 手上現貨（onHand）：不是預購開出的卡，累計進貨；記露天賣出不扣這個
// - 露天已賣（sold）：累計；店長在露天賣掉時手動記（−N）
// - 群內現貨已賣（shop）：群內現貨販售（kind = SHOP）裡有效的明細張數；店長代為退卡就回到剩餘
// - 導出張數（listed）：露天賣場上目前掛的張數；只用來提醒，不從剩餘扣
//
// 目前剩餘 ＝ 預購剩卡 ＋ 手上現貨 − 露天已賣 − 群內現貨已賣
// 用掉的（out）＝ 露天已賣 ＋ 群內現貨已賣；先用手上現貨，不夠才用到預購剩卡：用掉的預購剩卡 ＝ max(0, out − 手上現貨)
// 目前剩餘 ＜ 導出張數：露天掛的比實際多，提醒店長去露天下修數量（按「已調整」把導出張數設成目前剩餘）

import { MAX_STOCK_QTY } from '@/lib/sale/sale-input'

export type Stock = { leftover: number; onHand: number; sold: number; shop: number; listed: number }

// 從庫存拿走的：露天賣掉、群內現貨賣掉
export const used = (s: Stock) => s.sold + s.shop

export const available = (s: Stock) => s.leftover + s.onHand - used(s)

// 露天與群內現貨用掉的預購剩卡：遞補、調低開出張數都要扣掉這幾張（已經賣掉的卡不能再給別人）
export const leftoverUsed = (s: Stock) => Math.max(0, used(s) - s.onHand)

// 第 1 步群內現貨加購（只賣預購剩卡）最多能買幾張：不超過預購剩卡，也不超過目前剩餘
export const groupBuyable = (s: Stock) => Math.max(0, Math.min(s.leftover, available(s)))

// 扣減手上現貨最多幾張：手上現貨與目前剩餘都不能變負數
export const maxDeduct = (s: Stock) => Math.max(0, Math.min(s.onHand, available(s)))

// 能賣（導出、記露天賣出、群內現貨）的上限：預購剩卡要等公布配卡、價格定版才算（露天價從群友價算，定版前還會變），沒定版時只算手上現貨那部分
export const sellLimit = (s: Stock, leftoverUsable = true) =>
    Math.max(0, leftoverUsable ? available(s) : Math.min(available(s), s.onHand - used(s)))

// 露天要下修數量：目前剩餘比導出張數少
export const needsRutenAdjust = (s: Stock) => s.listed > Math.max(0, available(s))

// 庫存操作
// - sold：記露天賣出 N 張；剩餘與導出張數一起扣（導出張數最低 0），不會誤跳提醒；剩餘不夠（撞單）就擋下
// - unsell：更正露天已賣（記錯了）；有導出標記的品項導出張數加回（賣場其實還在），沒導出過的維持 0
// - adjusted：已到露天調整數量，導出張數設成目前剩餘
// - unlist：清除導出標記（露天賣場下架了、或下載後沒真的上傳）
// - restock / deduct：手上現貨補貨 / 扣減
// 賣出、已調整、清除讓導出張數歸 0 時清掉導出時間（賣場已下架），下次導出預設勾選
export type InventoryOp = { kind: 'sold' | 'unsell' | 'adjusted' | 'unlist' | 'restock' | 'deduct'; qty: number }
export const INVENTORY_OPS: InventoryOp['kind'][] = ['sold', 'unsell', 'adjusted', 'unlist', 'restock', 'deduct']
const QTY_OPS: InventoryOp['kind'][] = ['sold', 'unsell', 'restock', 'deduct']
export const needsQty = (kind: InventoryOp['kind']) => QTY_OPS.includes(kind)

export type OpPlan = { ok: true; next: Pick<Stock, 'onHand' | 'sold' | 'listed'>; clearExported: boolean } | { ok: false; error: string }

export const COLLISION_HINT = '可能和群內撞單：要取消群內那張，請到群內現貨訂單「代為退卡」後再記露天賣出；手上其實還有的話先補貨'

// exported：品項有導出標記；leftoverUsable：預購剩卡能不能賣（公布配卡、價格定版後才可以；沒有預購的品項不影響）
// pending：品項在還沒公布配卡的預購裡（預購優先：不能記露天賣出，跟不能導出一致）
export function planInventoryOp(
    s: Stock,
    op: InventoryOp,
    { exported = false, leftoverUsable = true, pending = false }: { exported?: boolean; leftoverUsable?: boolean; pending?: boolean } = {}
): OpPlan {
    const { qty } = op
    if (needsQty(op.kind) && (!Number.isInteger(qty) || qty < 1 || qty > MAX_STOCK_QTY)) {
        return { ok: false, error: `張數需為 1 ~ ${MAX_STOCK_QTY} 的整數` }
    }
    const fail = (error: string): OpPlan => ({ ok: false, error })
    const next = { onHand: s.onHand, sold: s.sold, listed: s.listed }
    switch (op.kind) {
        case 'sold': {
            if (pending) return fail('這張卡在還沒公布配卡的預購裡，公布配卡後才能記露天賣出')
            const limit = sellLimit(s, leftoverUsable)
            if (qty > limit) {
                const left = Math.max(0, available(s))
                if (limit < left) return fail(`最多只能記 ${limit} 張（預購剩卡要等價格定版才能賣）`)
                return fail(`目前剩餘 ${left} 張，${COLLISION_HINT}`)
            }
            next.sold += qty
            next.listed = Math.max(0, s.listed - qty)
            break
        }
        case 'unsell':
            if (qty > s.sold) return fail(`露天已賣只有 ${s.sold} 張`)
            next.sold -= qty
            if (exported) next.listed = s.listed + qty
            break
        case 'adjusted':
            next.listed = Math.max(0, available(s))
            break
        case 'unlist':
            next.listed = 0
            break
        case 'restock':
            if (s.onHand + qty > MAX_STOCK_QTY) return fail(`手上現貨最多 ${MAX_STOCK_QTY} 張`)
            next.onHand += qty
            break
        case 'deduct':
            if (qty > maxDeduct(s)) return fail(`最多只能扣 ${maxDeduct(s)} 張（手上現貨與目前剩餘都不能小於 0）`)
            next.onHand -= qty
            break
    }
    const zeroing = op.kind === 'sold' || op.kind === 'adjusted' || op.kind === 'unlist'
    return { ok: true, next, clearExported: zeroing && next.listed === 0 }
}

// 導出 CSV：張數 1 ~ 能賣的上限；預購還沒公布配卡的品項不能導出（預購優先）
export function planExport(
    s: Stock,
    qty: number,
    { pending = false, leftoverUsable = true }: { pending?: boolean; leftoverUsable?: boolean } = {}
): { ok: true } | { ok: false; error: string } {
    if (!Number.isInteger(qty) || qty < 1 || qty > MAX_STOCK_QTY) return { ok: false, error: `張數需為 1 ~ ${MAX_STOCK_QTY} 的整數` }
    if (pending) return { ok: false, error: '這張卡在還沒公布配卡的預購裡，公布配卡後才能導出' }
    const limit = sellLimit(s, leftoverUsable)
    if (qty > limit) return { ok: false, error: `最多只能導出 ${limit} 張${leftoverUsable ? '（目前剩餘）' : '（預購剩卡要等價格定版才能賣）'}` }
    return { ok: true }
}
