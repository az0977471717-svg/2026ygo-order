import type { SkuRow } from '@/app/admin/_components/sku-rows'
import type { FocusEvent } from 'react'
import { isInvalidPulled } from './opening-rules'

// 點進開出張數就全選：預填的數字直接打新的蓋掉，不用先按退格
const selectAll = (e: FocusEvent<HTMLInputElement>) => {
    try {
        e.currentTarget.select()
    } catch {
        // 少數瀏覽器的數字輸入框不支援選取，維持原本行為
    }
}

// 開盒對照的一行（有人訂購 demand / 無人訂購 empty 共用）
// - 一般模式：開出張數輸入框；開出比需求少標紅、預填標黃並有「✓ 正確」，下方顯示缺 / 多幾張
// - 追加模式：輸入框改填這次新開出的張數（+N），下方顯示「原本 X + N = 合計」，有填的標藍

export default function SkuLine({
    row: r,
    variant,
    appendMode,
    pulledValue,
    pulled,
    prefilled,
    add,
    addValue,
    readOnly = false,
    onPulledChange,
    onConfirmPrefill,
    onAddChange,
}: {
    row: SkuRow
    variant: 'demand' | 'empty'
    appendMode: boolean
    pulledValue: string // 開出張數輸入框的值（草稿優先）
    pulled: number | null
    prefilled: boolean
    add: number // 有效的追加張數
    addValue: string // 追加輸入框的值
    readOnly?: boolean
    onPulledChange: (value: string) => void
    onConfirmPrefill: () => void
    onAddChange: (value: string) => void
}) {
    const demand = variant === 'demand'
    const diff = demand && pulled !== null ? pulled - r.demand : null
    const short = diff !== null && diff < 0
    const rowBg = appendMode ? (add > 0 ? 'bg-sky-50' : '') : prefilled ? 'bg-amber-50' : ''
    const base = r.pulledQty ?? 0

    const stepPulled = (delta: number) => {
        const cur = pulled ?? 0
        const next = Math.max(0, cur + delta)
        onPulledChange(String(next))
    }
    const stepAdd = (delta: number) => {
        const next = Math.max(0, add + delta)
        onAddChange(next === 0 ? '' : String(next))
    }

    return (
        <div className={`grid gap-2 items-center px-3 ${demand ? 'grid-cols-[1fr_auto_auto] py-2.5' : 'grid-cols-[1fr_auto] py-2'} ${rowBg}`}>
            <div className="min-w-0">
                <div className="text-xs text-gray-500 flex items-center gap-1.5">
                    <span className="truncate">{r.cardNumber}</span>
                    <span className="shrink-0 font-bold bg-slate-200 text-slate-700 px-1.5 rounded">{r.rarity}</span>
                </div>
                <div className={`text-sm leading-snug line-clamp-2 ${demand ? 'font-bold' : ''}`}>{r.name}</div>
                {appendMode ? (
                    <div className={`text-[11px] ${add > 0 ? 'text-sky-700 font-bold' : 'text-gray-500'}`}>
                        原本 {base}
                        {add > 0 && ` + ${add} = ${base + add}`}
                    </div>
                ) : (
                    <>
                        {prefilled && (
                            <div className="flex items-center gap-2 text-[11px] text-amber-800">
                                <span>預填</span>
                                {!readOnly && (
                                    <button
                                        onClick={onConfirmPrefill}
                                        aria-label={`${r.cardNumber} ${r.rarity} 確認開出張數正確`}
                                        className="font-bold border border-amber-300 bg-white px-1.5 rounded"
                                    >
                                        ✓ 正確
                                    </button>
                                )}
                            </div>
                        )}
                        {short && <div className="text-[11px] text-red-600 font-bold">缺 {-diff} 張</div>}
                        {diff !== null && diff > 0 && <div className="text-[11px] text-emerald-600">多 {diff} 張</div>}
                    </>
                )}
            </div>
            {demand && <span className="w-10 text-center text-xl font-black text-emerald-600">{r.demand}</span>}
            {appendMode ? (
                <div className="flex items-center gap-1">
                    <button
                        type="button"
                        onClick={() => stepAdd(-1)}
                        disabled={add <= 0}
                        aria-label={`${r.cardNumber} ${r.rarity} 追加減一張`}
                        className="w-9 h-10 rounded-lg border border-slate-300 bg-white text-base font-bold text-slate-700 disabled:opacity-30"
                    >
                        −
                    </button>
                    <input
                        type="number"
                        inputMode="numeric"
                        onFocus={selectAll}
                        min={0}
                        value={addValue}
                        onChange={(e) => onAddChange(e.target.value)}
                        placeholder="+0"
                        aria-label={`${r.cardNumber} ${r.rarity} 追加開出張數`}
                        className={`w-12 h-10 text-center text-base font-bold border rounded-lg ${add > 0 ? 'border-sky-400 bg-sky-50' : 'bg-gray-50'}`}
                    />
                    <button
                        type="button"
                        onClick={() => stepAdd(1)}
                        aria-label={`${r.cardNumber} ${r.rarity} 追加加一張`}
                        className="w-9 h-10 rounded-lg border border-sky-300 bg-sky-50 text-base font-bold text-sky-800"
                    >
                        ＋
                    </button>
                </div>
            ) : readOnly ? (
                <input
                    type="number"
                    inputMode="numeric"
                        onFocus={selectAll}
                    min={0}
                    value={pulledValue}
                    disabled
                    aria-label={`${r.cardNumber} ${r.rarity} 開出張數`}
                    className={`w-16 h-10 text-center text-base font-bold border rounded-lg opacity-60 ${
                        short ? 'border-red-300 bg-red-50' : prefilled ? 'border-amber-300 bg-amber-50' : 'bg-gray-50'
                    }`}
                />
            ) : (
                <div className="flex items-center gap-1">
                    <button
                        type="button"
                        onClick={() => stepPulled(-1)}
                        disabled={pulled === null || pulled <= 0}
                        aria-label={`${r.cardNumber} ${r.rarity} 開出減一張`}
                        className="w-9 h-10 rounded-lg border border-slate-300 bg-white text-base font-bold text-slate-700 disabled:opacity-30"
                    >
                        −
                    </button>
                    <input
                        type="number"
                        inputMode="numeric"
                        onFocus={selectAll}
                        min={0}
                        value={pulledValue}
                        onChange={(e) => onPulledChange(e.target.value)}
                        aria-label={`${r.cardNumber} ${r.rarity} 開出張數`}
                        aria-invalid={isInvalidPulled(pulledValue) || undefined}
                        className={`w-12 h-10 text-center text-base font-bold border rounded-lg ${
                            isInvalidPulled(pulledValue)
                                ? 'border-red-500 bg-red-50 text-red-700'
                                : short
                                  ? 'border-red-300 bg-red-50'
                                  : prefilled
                                    ? 'border-amber-300 bg-amber-50'
                                    : 'bg-gray-50'
                        }`}
                    />
                    <button
                        type="button"
                        onClick={() => stepPulled(1)}
                        aria-label={`${r.cardNumber} ${r.rarity} 開出加一張`}
                        className="w-9 h-10 rounded-lg border border-slate-300 bg-white text-base font-bold text-slate-700"
                    >
                        ＋
                    </button>
                </div>
            )}
        </div>
    )
}
