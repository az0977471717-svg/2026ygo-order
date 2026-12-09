'use client'

import { useState } from 'react'
import { filterCards, MAX_QTY, parseQty, type WizardCard } from './wizard-rules'

// 直接上露天：填手上每個品項有幾張（0 = 不上架）；價格在下一步的露天導出頁設定
export default function StepStock({
    cards,
    qty,
    onChange,
}: {
    cards: WizardCard[]
    qty: Readonly<Record<number, number>>
    onChange: (next: Record<number, number>) => void
}) {
    const [query, setQuery] = useState('')
    const [onlyFilled, setOnlyFilled] = useState(false)
    const rows = filterCards(cards, query).flatMap((c) =>
        c.skus.filter((s) => !onlyFilled || (qty[s.id] ?? 0) > 0).map((s) => ({ card: c, sku: s }))
    )
    const set = (skuId: number, n: number) => onChange({ ...qty, [skuId]: Math.max(0, Math.min(MAX_QTY, n)) })

    return (
        <div className="space-y-3">
            <p className="text-xs text-gray-600">填手上每個品項有幾張，0 的不上架。價格下一步在露天導出頁設定（可以用公式或個別填）；張數之後也能在開盒配卡改。</p>
            <div className="flex flex-wrap items-center gap-2">
                <input
                    type="search"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="搜尋卡號或卡名"
                    aria-label="搜尋卡號或卡名"
                    className="flex-1 min-w-40 text-sm border rounded-lg px-3 py-2 bg-white"
                />
                <button
                    onClick={() => setOnlyFilled((v) => !v)}
                    aria-pressed={onlyFilled}
                    className={`text-xs px-3 py-2 rounded-lg border ${onlyFilled ? 'bg-slate-800 border-slate-800 text-white font-bold' : 'bg-white'}`}
                >
                    只看有張數
                </button>
            </div>
            <ul className="space-y-1.5">
                {rows.map(({ card, sku }) => {
                    const n = qty[sku.id] ?? 0
                    return (
                        <li key={sku.id} className={`bg-white rounded-xl p-2 flex items-center gap-2.5 shadow-sm ${n > 0 ? '' : 'opacity-70'}`}>
                            <div className="w-9 shrink-0 aspect-[59/86] rounded overflow-hidden bg-slate-200">
                                {card.imageUrl && (
                                    // eslint-disable-next-line @next/next/no-img-element
                                    <img src={card.imageUrl} alt="" loading="lazy" className="w-full h-full object-cover" />
                                )}
                            </div>
                            <div className="flex-1 min-w-0">
                                <p className="text-[11px] text-gray-500">{card.cardNumber}</p>
                                <p className="text-sm font-bold truncate">
                                    {sku.rarity}
                                    <span className="ml-1.5 font-normal text-gray-600">{card.nameZh || card.name}</span>
                                </p>
                            </div>
                            <div className="flex items-center border rounded-lg shrink-0">
                                <button onClick={() => set(sku.id, n - 1)} disabled={n === 0} aria-label="少一張" className="w-9 h-10 text-lg disabled:opacity-30">
                                    −
                                </button>
                                <input
                                    inputMode="numeric"
                                    value={n === 0 ? '' : String(n)}
                                    placeholder="0"
                                    onChange={(e) => set(sku.id, parseQty(e.target.value))}
                                    aria-label={`${card.cardNumber} ${sku.rarity} 張數`}
                                    className="w-10 h-10 text-center font-bold outline-none bg-transparent"
                                />
                                <button onClick={() => set(sku.id, n + 1)} aria-label="多一張" className="w-9 h-10 text-lg">
                                    +
                                </button>
                            </div>
                        </li>
                    )
                })}
            </ul>
            {rows.length === 0 && <p className="text-center text-sm text-gray-500 py-6">{onlyFilled ? '還沒有填張數的品項' : '沒有符合的卡'}</p>}
        </div>
    )
}
