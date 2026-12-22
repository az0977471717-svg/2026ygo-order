// 搬到一份庫存（scripts/migrate-inventory.mjs）時，一個品項怎麼算；純函式，見 migrate-plan.test.ts
// - stock：進行中露天上架的這個品項（hand = 現在手上張數；導出過的有 exportedAt，exportedQty = 當時導出的張數，舊資料可能沒有）
// - preorder：單卡預購導出過的剩卡（left = 現在的預購剩卡）
// 在露天 = 兩邊各自 min(導出張數, 現在剩的) 再相加；在露天大於 0 才留導出標記（取較晚的時間），賣光的不留，之後補貨可以再導出

type Exported = { exportedAt: Date | null; exportedQty: number | null }

export type MigrateSkuInput = {
    stock: (Exported & { hand: number })[]
    preorder: (Exported & { left: number })[]
}

export type MigrateSkuPlan = { onHand: number; ruten: number; fromStock: number; fromPreorder: number; exportedAt: Date | null; both: boolean }

const later = (a: Date | null, b: Date | null) => (!a ? b : !b ? a : a > b ? a : b)

export function planSkuMigration({ stock, preorder }: MigrateSkuInput): MigrateSkuPlan {
    let onHand = 0
    let fromStock = 0
    let fromPreorder = 0
    let exportedAt: Date | null = null
    for (const s of stock) {
        const hand = Math.max(0, s.hand)
        onHand += hand
        if (!s.exportedAt) continue
        const r = Math.min(s.exportedQty ?? hand, hand)
        fromStock += r
        if (r > 0) exportedAt = later(exportedAt, s.exportedAt)
    }
    for (const p of preorder) {
        if (!p.exportedAt) continue
        const left = Math.max(0, p.left)
        const r = Math.min(p.exportedQty ?? left, left)
        fromPreorder += r
        if (r > 0) exportedAt = later(exportedAt, p.exportedAt)
    }
    return { onHand, ruten: fromStock + fromPreorder, fromStock, fromPreorder, exportedAt, both: fromStock > 0 && fromPreorder > 0 }
}
