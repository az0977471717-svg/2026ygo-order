import { useState } from 'react'
import { MAX_PRICE } from '@/lib/order/bill'
import type { SkuRow } from '@/app/admin/_components/sku-rows'

// 批量定價：依稀有度一次填入價格（只填進草稿），個別要改的再自行修改，最後一起儲存
// 範圍「全部品項」包含無人訂購的品項，選了才載入（onLoadEmpty）；emptyRows 為 null 表示還沒載入

export default function BatchPriceForm({
    rarities,
    demandRows,
    emptyRows,
    inputValue,
    onLoadEmpty,
    onApply,
}: {
    rarities: string[]
    demandRows: SkuRow[]
    emptyRows: SkuRow[] | null
    inputValue: (r: SkuRow) => string
    onLoadEmpty: () => void
    onApply: (targets: SkuRow[], value: string) => void
}) {
    const [batchRarities, setBatchRarities] = useState<string[]>([])
    const [onlyUnpriced, setOnlyUnpriced] = useState(true)
    const [all, setAll] = useState(false)
    const [price, setPrice] = useState('')

    const targets = [...demandRows, ...(all ? (emptyRows ?? []) : [])].filter(
        (r) => batchRarities.includes(r.rarity) && (!onlyUnpriced || inputValue(r) === '')
    )
    const priceNum = Number(price)
    const priceValid = price.trim() !== '' && Number.isInteger(priceNum) && priceNum >= 0 && priceNum <= MAX_PRICE
    const loadingEmpty = all && emptyRows === null

    const toggleRarity = (rarity: string) =>
        setBatchRarities((prev) => (prev.includes(rarity) ? prev.filter((r) => r !== rarity) : [...prev, rarity]))
    const setScopeAll = (next: boolean) => {
        setAll(next)
        if (next && emptyRows === null) onLoadEmpty()
    }
    const apply = () => {
        if (!priceValid || targets.length === 0) return
        onApply(targets, String(priceNum))
    }

    return (
        <div className="space-y-3 px-1">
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
                    <input type="radio" checked={onlyUnpriced} onChange={() => setOnlyUnpriced(true)} />
                    只填未定價
                </label>
                <label className="flex items-center gap-1">
                    <input type="radio" checked={!onlyUnpriced} onChange={() => setOnlyUnpriced(false)} />
                    覆蓋已定價
                </label>
                <span className="text-gray-300">|</span>
                <label className="flex items-center gap-1">
                    <input type="radio" checked={!all} onChange={() => setScopeAll(false)} />
                    有人訂購的
                </label>
                <label className="flex items-center gap-1">
                    <input type="radio" checked={all} onChange={() => setScopeAll(true)} />
                    全部品項
                </label>
            </div>
            <div className="flex items-center gap-2">
                <span className="text-gray-400 text-sm">$</span>
                <input
                    type="number"
                    inputMode="numeric"
                    min={0}
                    max={MAX_PRICE}
                    value={price}
                    onChange={(e) => setPrice(e.target.value)}
                    placeholder="價格"
                    aria-label="批量定價價格"
                    className="w-28 text-right text-sm border rounded-lg px-2 py-1.5 bg-gray-50"
                />
                <button
                    onClick={apply}
                    disabled={!priceValid || targets.length === 0 || loadingEmpty}
                    className="flex-1 bg-slate-800 text-white py-2 rounded-lg font-bold text-sm disabled:opacity-40"
                >
                    {loadingEmpty ? '載入品項中...' : batchRarities.length === 0 ? '請先選稀有度' : `套用到 ${targets.length} 個品項`}
                </button>
            </div>
            <p className="text-[10px] text-gray-400">套用後只是填進下方的輸入框（黃色），可再逐項調整，按「儲存價格」才會生效。</p>
        </div>
    )
}
