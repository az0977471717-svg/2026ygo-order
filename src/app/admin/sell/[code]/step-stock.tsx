'use client'

import { useState } from 'react'
import { fillQty, filterCards, MAX_QTY, parseQty, raritiesOf, type WizardCard } from './sell-rules'

// 直接上露天：填手上每個品項有幾張（0 = 不上架）；價格在下一步的露天導出頁設定
// 快速填寫：
// - 稀有度篩選＋一鍵全填：點 UR → 「這 N 項全部填 1 / 2 / 清 0」（開一盒高稀有度通常一張一張，一次填完再改例外）
// - 點卡片那一列 = 多一張（手上一疊卡，看到一張點一下，不用對準 + 號）
// - 搜尋只打數字跳卡號：15 → JP015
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
    const [rarity, setRarity] = useState<string | null>(null)
    const [onlyFilled, setOnlyFilled] = useState(false)
    const searched = filterCards(cards, query)
    const all = searched.flatMap((c) => c.skus.map((s) => ({ card: c, sku: s })))
    const rarities = raritiesOf(cards)
    const rows = all.filter(({ sku }) => (rarity === null || sku.rarity === rarity) && (!onlyFilled || (qty[sku.id] ?? 0) > 0))
    const set = (skuId: number, n: number) => onChange({ ...qty, [skuId]: Math.max(0, Math.min(MAX_QTY, n)) })
    const fillShown = (n: number) => onChange(fillQty(qty, rows.map((r) => r.sku.id), n))
    const chip = (active: boolean) =>
        `text-xs px-2.5 py-1.5 rounded-full border ${active ? 'bg-slate-800 border-slate-800 text-white font-bold' : 'bg-white border-slate-300'}`

    return (
        <div className="space-y-3">
            <p className="text-xs text-gray-600">填手上每個品項有幾張，0 的不上架。價格下一步在露天導出頁設定（可以用公式或個別填）；張數之後也能在露天導出頁改。</p>
            <div className="flex flex-wrap items-center gap-2">
                <input
                    type="search"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="搜尋卡號或卡名（打 15 跳到 JP015）"
                    aria-label="搜尋卡號或卡名"
                    className="flex-1 min-w-40 text-sm border rounded-lg px-3 py-2 bg-white"
                />
                <button onClick={() => setOnlyFilled((v) => !v)} aria-pressed={onlyFilled} className={chip(onlyFilled).replace('py-1.5', 'py-2')}>
                    只看有張數
                </button>
            </div>

            {/* 稀有度篩選（數字是目前搜尋範圍內的品項數） */}
            {rarities.length > 1 && (
                <div className="flex flex-wrap gap-1.5" aria-label="稀有度篩選">
                    <button onClick={() => setRarity(null)} aria-pressed={rarity === null} className={chip(rarity === null)}>
                        全部 {all.length}
                    </button>
                    {rarities.map((r) => (
                        <button key={r} onClick={() => setRarity(r === rarity ? null : r)} aria-pressed={rarity === r} className={chip(rarity === r)}>
                            {r} {all.filter((x) => x.sku.rarity === r).length}
                        </button>
                    ))}
                </div>
            )}

            {/* 一鍵全填：選了稀有度或搜尋後，畫面上這些品項一起填 */}
            {(rarity !== null || query.trim() !== '') && rows.length > 0 && (
                <div className="flex items-center gap-2 bg-slate-800 text-white rounded-xl px-3 py-2 text-xs">
                    <span className="flex-1 min-w-0">
                        {rarity ?? '搜尋到的'} 這 {rows.length} 項全部填
                    </span>
                    {[1, 2].map((n) => (
                        <button key={n} onClick={() => fillShown(n)} className="bg-white text-slate-800 font-bold rounded-md px-3 py-1.5">
                            {n}
                        </button>
                    ))}
                    <button onClick={() => fillShown(0)} className="bg-slate-600 rounded-md px-3 py-1.5">
                        清 0
                    </button>
                </div>
            )}

            <p className="text-[11px] text-gray-500">點卡片那一列 = 多一張（連點幾下就是幾張）</p>
            <ul className="space-y-1.5">
                {rows.map(({ card, sku }) => {
                    const n = qty[sku.id] ?? 0
                    return (
                        <li key={sku.id} className={`rounded-xl flex items-center gap-2.5 shadow-sm ${n > 0 ? 'bg-emerald-50' : 'bg-white opacity-80'}`}>
                            <button
                                type="button"
                                onClick={() => set(sku.id, n + 1)}
                                aria-label={`${card.cardNumber} ${sku.rarity} 多一張`}
                                className="flex-1 min-w-0 flex items-center gap-2.5 p-2 text-left"
                            >
                                <span className="w-9 shrink-0 aspect-[59/86] rounded overflow-hidden bg-slate-200">
                                    {card.imageUrl && (
                                        // eslint-disable-next-line @next/next/no-img-element
                                        <img src={card.imageUrl} alt="" loading="lazy" className="w-full h-full object-cover" />
                                    )}
                                </span>
                                <span className="flex-1 min-w-0">
                                    <span className="block text-[11px] text-gray-500">{card.cardNumber}</span>
                                    <span className="block text-sm font-bold truncate">
                                        {sku.rarity}
                                        <span className="ml-1.5 font-normal text-gray-600">{card.nameZh || card.name}</span>
                                    </span>
                                </span>
                            </button>
                            <div className="flex items-center border rounded-lg shrink-0 mr-2 bg-white">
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
