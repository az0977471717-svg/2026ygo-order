// 露天・庫存的批次操作（純函式，路由與測試共用）
// - unlist：批次清除導出標記（露天賣場下架了、或下載後沒真的上傳）：導出張數歸 0、清掉導出時間；重送也一樣，不用比對張數
// - restock：批次補手上現貨 +N。相加不怕同時操作，但要帶送出編號（requestId）防網路斷線重送加兩次
// 整批驗證全部通過才寫入；有任何一項不行就整批不存
import { planInventoryOp, type Stock } from './inventory-math'

export type BatchKind = 'unlist' | 'restock'
export const BATCH_KINDS: BatchKind[] = ['unlist', 'restock']
export const BATCH_MAX_ITEMS = 500
export const RESTOCK_MAX = 999
export const BATCH_LABELS: Record<BatchKind, string> = { unlist: '清除導出標記', restock: '補貨' }

export type BatchItem = { skuId: number; qty: number }
type Parsed = { ok: true; items: BatchItem[] } | { ok: false; error: string }

// 解析 body.items：整數、張數範圍、不能重複、數量上限；清除導出標記不用張數
export function parseBatchItems(kind: BatchKind, raw: unknown): Parsed {
    if (!Array.isArray(raw) || raw.length === 0) return { ok: false, error: '沒有要處理的品項' }
    if (raw.length > BATCH_MAX_ITEMS) return { ok: false, error: `一次最多 ${BATCH_MAX_ITEMS} 項，請分批` }
    const items: BatchItem[] = []
    for (const r of raw) {
        const skuId = Number(r?.skuId)
        const qty = kind === 'unlist' ? 0 : Number(r?.qty)
        if (!Number.isInteger(skuId) || (kind === 'restock' && (!Number.isInteger(qty) || qty < 1 || qty > RESTOCK_MAX))) {
            return { ok: false, error: kind === 'restock' ? `補貨張數需為 1 ~ ${RESTOCK_MAX} 的整數` : '品項格式不對' }
        }
        items.push({ skuId, qty })
    }
    if (new Set(items.map((i) => i.skuId)).size !== items.length) return { ok: false, error: '品項重複' }
    return { ok: true, items }
}

export type BatchCurrent = Stock & { exportedAt: Date | null; label: string }
export type BatchChange = {
    skuId: number
    qty: number // 補貨張數；清除導出標記是清掉的導出張數
    before: { onHand: number; listed: number }
    next: Pick<Stock, 'onHand' | 'sold' | 'listed'>
    exportedAt: Date | null // 寫入後的導出時間（清除會變 null）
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
        const plan = planInventoryOp(c, { kind, qty })
        if (!plan.ok) {
            errors.push(`${c.label}：${plan.error}`)
            continue
        }
        changes.push({
            skuId,
            qty: kind === 'unlist' ? c.listed : qty,
            before: { onHand: c.onHand, listed: c.listed },
            next: plan.next,
            exportedAt: plan.clearExported ? null : c.exportedAt,
        })
    }
    if (errors.length) {
        const more = errors.length > MAX_LISTED ? `…等 ${errors.length} 項` : ''
        return { ok: false, error: `整批沒有儲存：${errors.slice(0, MAX_LISTED).join('；')}${more}` }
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
            changes.map((c) => [c.skuId, kind === 'unlist' ? { listed: [c.before.listed, c.next.listed] } : { onHand: [c.before.onHand, c.next.onHand] }])
        ),
        ...(requestId ? { requestId } : {}),
    }
}
