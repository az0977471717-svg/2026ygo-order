// 露天・庫存的批次操作（純函式，路由與測試共用）
// - return：批次全部撥回。qty 是畫面上看到的在露天張數，要等於現在的張數（有人剛追加撥出、記賣出就整批擋下，不會多撥回）
// - restock：批次補手上現貨 +N。相加不怕同時操作，但要帶送出編號（requestId）防網路斷線重送加兩次
// 整批驗證全部通過才寫入；有任何一項不行就整批不存
import { planInventoryOp, type Stock } from './inventory-math'

export type BatchKind = 'return' | 'restock'
export const BATCH_KINDS: BatchKind[] = ['return', 'restock']
export const BATCH_MAX_ITEMS = 500
export const RESTOCK_MAX = 999
export const BATCH_LABELS: Record<BatchKind, string> = { return: '撥回', restock: '補貨' }

export type BatchItem = { skuId: number; qty: number }
type Parsed = { ok: true; items: BatchItem[] } | { ok: false; error: string }

// 解析 body.items：整數、張數範圍、不能重複、數量上限
export function parseBatchItems(kind: BatchKind, raw: unknown): Parsed {
    if (!Array.isArray(raw) || raw.length === 0) return { ok: false, error: '沒有要處理的品項' }
    if (raw.length > BATCH_MAX_ITEMS) return { ok: false, error: `一次最多 ${BATCH_MAX_ITEMS} 項，請分批` }
    const items: BatchItem[] = []
    for (const r of raw) {
        const skuId = Number(r?.skuId)
        const qty = Number(r?.qty)
        if (!Number.isInteger(skuId) || !Number.isInteger(qty) || qty < 1 || (kind === 'restock' && qty > RESTOCK_MAX)) {
            return { ok: false, error: kind === 'restock' ? `補貨張數需為 1 ~ ${RESTOCK_MAX} 的整數` : '撥回張數需為 1 以上的整數' }
        }
        items.push({ skuId, qty })
    }
    if (new Set(items.map((i) => i.skuId)).size !== items.length) return { ok: false, error: '品項重複' }
    return { ok: true, items }
}

export type BatchCurrent = Stock & { exportedAt: Date | null; label: string }
export type BatchChange = {
    skuId: number
    qty: number
    before: { onHand: number; ruten: number; sold: number }
    next: Pick<Stock, 'onHand' | 'ruten' | 'sold'>
    exportedAt: Date | null // 寫入後的導出標記（撥回全部會清成 null）
}
type Planned = { ok: true; changes: BatchChange[]; total: number } | { ok: false; error: string }

const MAX_LISTED = 5

// 依現在的庫存算出每項寫入後的張數；錯誤最多列 5 項
export function planBatch(kind: BatchKind, items: BatchItem[], current: Map<number, BatchCurrent>): Planned {
    const errors: string[] = []
    const changes: BatchChange[] = []
    for (const { skuId, qty } of items) {
        const c = current.get(skuId)
        if (!c) {
            errors.push(`品項 ${skuId} 不屬於此卡盒`)
            continue
        }
        if (kind === 'return' && c.ruten !== qty) {
            errors.push(`${c.label} 的在露天剛被改過（現在 ${c.ruten} 張）`)
            continue
        }
        const plan = planInventoryOp(c, { kind, qty })
        if (!plan.ok) {
            errors.push(`${c.label}：${plan.error}`)
            continue
        }
        changes.push({
            skuId,
            qty,
            before: { onHand: c.onHand, ruten: c.ruten, sold: c.sold },
            next: plan.next,
            exportedAt: plan.clearExported ? null : c.exportedAt,
        })
    }
    if (errors.length) {
        const more = errors.length > MAX_LISTED ? `…等 ${errors.length} 項` : ''
        const stale = kind === 'return' && errors.some((e) => e.includes('剛被改過')) ? '，請重新整理' : ''
        return { ok: false, error: `整批沒有儲存：${errors.slice(0, MAX_LISTED).join('；')}${more}${stale}` }
    }
    return { ok: true, changes, total: changes.reduce((n, c) => n + c.qty, 0) }
}

// 操作紀錄 afterVal：一筆記整批；items 是每項的前後張數
export function batchAuditAfter(kind: BatchKind, changes: BatchChange[], requestId: string | null) {
    return {
        op: kind,
        rows: changes.length,
        qty: changes.reduce((n, c) => n + c.qty, 0),
        items: Object.fromEntries(
            changes.map((c) => [c.skuId, kind === 'return' ? { ruten: [c.before.ruten, c.next.ruten] } : { onHand: [c.before.onHand, c.next.onHand] }])
        ),
        ...(requestId ? { requestId } : {}),
    }
}
