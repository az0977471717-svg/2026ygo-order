import { useState } from 'react'
import type { SkuRow } from '@/app/admin/_components/sku-rows'
import { sortRarities } from '@/lib/box/rarity'
import { parseQty } from './opening-rules'

// 無人訂購（含不開團的卡盒）：依稀有度批次填開出張數，選稀有度與張數一次填入（黃色＝預填），再逐項改
// inputValue：品項目前開出張數輸入框的值；onApply：把這些品項填成 qty 並標成預填
// 選擇的狀態由上層持有（useEmptyBatchState），存檔重新載入、收合無人訂購區後選好的稀有度與張數都保留

export function useEmptyBatchState() {
    const [selected, setSelected] = useState<string[]>([])
    const [qty, setQty] = useState('')
    const [onlyEmpty, setOnlyEmpty] = useState(true)
    return { selected, setSelected, qty, setQty, onlyEmpty, setOnlyEmpty }
}

export default function EmptyBatchFill({
    state,
    rows,
    inputValue,
    pendingCount,
    onApply,
}: {
    state: ReturnType<typeof useEmptyBatchState>
    rows: SkuRow[]
    inputValue: (r: SkuRow) => string
    pendingCount: number // 無人訂購還沒確認的預填數
    onApply: (targets: SkuRow[], qty: number) => void
}) {
    const { selected, setSelected, qty, setQty, onlyEmpty, setOnlyEmpty } = state

    const rarities = sortRarities([...new Set(rows.map((r) => r.rarity))], (r) => r)
    if (rarities.length === 0) return null
    const targets = rows.filter((r) => selected.includes(r.rarity) && (!onlyEmpty || inputValue(r) === ''))
    const parsed = parseQty(qty)
    const toggle = (rarity: string) => setSelected((prev) => (prev.includes(rarity) ? prev.filter((r) => r !== rarity) : [...prev, rarity]))

    return (
        <div className="px-3 py-3 space-y-2 bg-amber-50/40">
            <div className="text-xs font-bold text-slate-700">⚡ 依稀有度批次填開出張數</div>
            <div className="flex flex-wrap gap-1.5">
                {rarities.map((rarity) => {
                    const on = selected.includes(rarity)
                    return (
                        <button
                            key={rarity}
                            onClick={() => toggle(rarity)}
                            aria-pressed={on}
                            className={`text-xs font-bold px-2.5 py-1 rounded-full border ${
                                on ? 'bg-slate-800 text-white border-slate-800' : 'bg-white text-slate-600 border-slate-300'
                            }`}
                        >
                            {rarity}
                        </button>
                    )
                })}
            </div>
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-gray-600">
                <label className="flex items-center gap-1">
                    <input type="radio" checked={onlyEmpty} onChange={() => setOnlyEmpty(true)} />
                    只填還沒填的
                </label>
                <label className="flex items-center gap-1">
                    <input type="radio" checked={!onlyEmpty} onChange={() => setOnlyEmpty(false)} />
                    覆蓋已填的
                </label>
            </div>
            <div className="flex items-center gap-2">
                <input
                    type="number"
                    inputMode="numeric"
                    min={0}
                    max={999}
                    value={qty}
                    onChange={(e) => setQty(e.target.value)}
                    placeholder="張數"
                    aria-label="批次填的開出張數"
                    className="w-20 text-center text-sm border rounded-lg px-2 py-1.5 bg-white"
                />
                <button
                    onClick={() => parsed.valid && onApply(targets, parsed.value)}
                    disabled={!parsed.valid || targets.length === 0}
                    className="flex-1 bg-amber-500 text-white py-2 rounded-lg font-bold text-xs disabled:opacity-40"
                >
                    {selected.length === 0 ? '請先選稀有度' : `套用到 ${targets.length} 個品項`}
                </button>
            </div>
            <p className="text-[10px] text-gray-500">
                套用後標黃色（預填），開盒對照時逐項改或按「✓ 正確」，按「儲存張數」才生效。
                {pendingCount > 0 && <strong className="text-amber-800">　還有 {pendingCount} 項預填沒確認</strong>}
            </p>
        </div>
    )
}
