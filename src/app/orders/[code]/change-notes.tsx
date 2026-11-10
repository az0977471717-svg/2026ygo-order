import { formatPrice } from '@/lib/order/bill'

// 品項下方的說明：定版後管理員的改價、公布配卡後調低開出張數

// 公布配卡後管理員調低開出張數的紀錄（含原因）
export type QtyChange = { skuId: number; before: number | null; after: number | null; reason: string; createdAt: string }
// 定版後管理員的改價（修正價格 / 行情調整），還沒結帳的卡顯示說明
export type PriceChange = {
    skuId: number
    kind: 'CORRECTION' | 'MARKET'
    before: number | null
    after: number | null
    reason: string
    createdAt: string
}

// 改價說明，依時間先後，例如「行情調整 ↓ $100 → $80：原因」「修正價格 ↓ $80 → $70：原因」
export function PriceChangeNotes({ changes }: { changes: PriceChange[] }) {
    if (changes.length === 0) return null
    return (
        <div className="space-y-0.5">
            {changes.map((c, i) => {
                const down = c.before !== null && c.after !== null && c.after < c.before
                return (
                    <p
                        key={i}
                        className={`text-[11px] rounded px-1.5 py-0.5 ${down ? 'text-emerald-800 bg-emerald-50' : 'text-orange-800 bg-orange-50'}`}
                    >
                        {down ? '↓' : '↑'} {c.kind === 'MARKET' ? '行情調整' : '修正價格'} {c.before === null ? '—' : formatPrice(c.before)} →{' '}
                        {c.after === null ? '—' : formatPrice(c.after)}（{new Date(c.createdAt).toLocaleDateString()}）{c.reason && `：${c.reason}`}
                    </p>
                )
            })}
        </div>
    )
}

// 調低開出張數的說明，例如「開出張數 5 → 3：原因」
export function QtyChangeNotes({ changes }: { changes: QtyChange[] }) {
    if (changes.length === 0) return null
    return (
        <div className="space-y-0.5">
            {changes.map((c, i) => (
                <p key={i} className="text-[11px] text-amber-800 bg-amber-50 rounded px-1.5 py-0.5">
                    ⚠️ 開出張數 {c.before ?? '—'} → {c.after ?? '未填'}（{new Date(c.createdAt).toLocaleDateString()}）：{c.reason}
                </p>
            ))}
        </div>
    )
}
