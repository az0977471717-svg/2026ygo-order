import { useState } from 'react'
import { MAX_RUTEN_PRICE, type RutenItem } from '@/lib/ruten/ruten'
import { sortRarities } from '@/lib/box/rarity'

// 批次設定露天價（可收合）：選稀有度 → 只填還沒個別指定的（或覆蓋）→ 填進輸入框，按「儲存露天價」才生效
// overrideValue：品項目前露天價欄的值（草稿優先）；onApply：把這些品項的露天價欄填入 value

export default function BatchPricePanel({
    items,
    overrideValue,
    onApply,
    defaultOpen = false,
    itemMode = false,
}: {
    items: RutenItem[]
    overrideValue: (i: RutenItem) => string
    onApply: (skuIds: number[], value: string) => void
    defaultOpen?: boolean
    itemMode?: boolean
}) {
    const [open, setOpen] = useState(defaultOpen)
    const [batchRarities, setBatchRarities] = useState<string[]>([])
    const [onlyEmpty, setOnlyEmpty] = useState(true)
    const [price, setPrice] = useState('')
    const [appliedHint, setAppliedHint] = useState('')

    const rarities = sortRarities([...new Set(items.map((i) => i.rarity))], (r) => r)
    const targets = items.filter((i) => batchRarities.includes(i.rarity) && (!onlyEmpty || overrideValue(i) === ''))
    const priceNum = Number(price)
    const priceValid = price.trim() !== '' && Number.isInteger(priceNum) && priceNum >= 0 && priceNum <= MAX_RUTEN_PRICE
    const toggleRarity = (rarity: string) =>
        setBatchRarities((prev) => (prev.includes(rarity) ? prev.filter((r) => r !== rarity) : [...prev, rarity]))
    const apply = () => {
        if (!priceValid || targets.length === 0) return
        onApply(
            targets.map((i) => i.skuId),
            String(priceNum)
        )
        setAppliedHint(`已套用 $${priceNum} 到 ${targets.length} 個品項（記得按底部「💾 存價」）`)
    }

    return (
        <div className="mx-4 mb-3 border rounded-lg">
            <button
                onClick={() => setOpen((v) => !v)}
                aria-expanded={open}
                className="w-full flex justify-between px-3 py-2 text-xs font-bold text-slate-700"
            >
                <span>⚡ 批次設定露天價</span>
                <span className="font-normal text-gray-400">{open ? '收合 ▲' : '展開 ▼'}</span>
            </button>
            {open && (
                <div className="space-y-2 px-3 pb-3">
                    <div className="flex flex-wrap gap-1.5">
                        {rarities.map((rarity) => {
                            const on = batchRarities.includes(rarity)
                            return (
                                <button
                                    key={rarity}
                                    onClick={() => toggleRarity(rarity)}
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
                            <input type="radio" name="ruten-batch-mode" checked={onlyEmpty} onChange={() => setOnlyEmpty(true)} />
                            只填還沒指定的
                        </label>
                        <label className="flex items-center gap-1">
                            <input type="radio" name="ruten-batch-mode" checked={!onlyEmpty} onChange={() => setOnlyEmpty(false)} />
                            覆蓋已指定的
                        </label>
                    </div>
                    <div className="flex items-center gap-2">
                        <span className="text-gray-400 text-sm">$</span>
                        <input
                            type="number"
                            inputMode="numeric"
                            min={0}
                            max={MAX_RUTEN_PRICE}
                            value={price}
                            onChange={(e) => setPrice(e.target.value)}
                            placeholder="露天價"
                            aria-label="批次設定的露天價"
                            className="w-28 text-right text-sm border rounded-lg px-2 py-1.5 bg-gray-50"
                        />
                        <button
                            onClick={apply}
                            disabled={!priceValid || targets.length === 0}
                            className="flex-1 bg-slate-800 text-white py-2 rounded-lg font-bold text-xs disabled:opacity-40"
                        >
                            {batchRarities.length === 0 ? (itemMode ? '請先選款式' : '請先選稀有度') : `套用到 ${targets.length} 個品項`}
                        </button>
                    </div>
                    {appliedHint && <p className="text-[11px] font-bold text-emerald-700">✓ {appliedHint}</p>}
                    <p className="text-[10px] text-gray-400">
                        套用後只是填進下方的露天價欄（黃色），可再逐項調整，按「💾 存價」或導出時才會存起來。
                    </p>
                </div>
            )}
        </div>
    )
}
