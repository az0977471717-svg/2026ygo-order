'use client'

import { useState } from 'react'
import { filterCards, raritiesOf, toggleCard, toggleSku, type WizardCard } from './sell-rules'

// 開團賣單卡：勾選這團要讓群友訂的卡與稀有度（預設全選，不賣的取消）
// - 點卡圖：整張卡全勾 / 全取消；點稀有度：只切換那一個
// - 全選 / 全不選只作用在目前搜尋、篩選出來的卡
export default function StepPick({
    cards,
    selected,
    onChange,
}: {
    cards: WizardCard[]
    selected: ReadonlySet<number>
    onChange: (next: Set<number>) => void
}) {
    const [query, setQuery] = useState('')
    const [only, setOnly] = useState<Set<string> | null>(null)
    const shown = filterCards(cards, query, only)
    const rarities = raritiesOf(cards)

    const setShown = (on: boolean) => {
        const next = new Set(selected)
        for (const c of shown)
            for (const s of c.skus) {
                if (only && !only.has(s.rarity)) continue
                if (on) next.add(s.id)
                else next.delete(s.id)
            }
        onChange(next)
    }
    const toggleOnly = (r: string) => {
        const next = new Set(only ?? [])
        if (next.has(r)) next.delete(r)
        else next.add(r)
        setOnly(next.size > 0 ? next : null)
    }

    return (
        <div className="space-y-3">
            <p className="text-xs text-gray-600">勾選這團要讓群友訂的卡與稀有度。預設全選，不賣的取消就好；沒勾的群友看不到、也訂不到。</p>
            <div className="flex flex-wrap items-center gap-2">
                <input
                    type="search"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="搜尋卡號或卡名"
                    aria-label="搜尋卡號或卡名"
                    className="flex-1 min-w-40 text-sm border rounded-lg px-3 py-2 bg-white"
                />
                <button onClick={() => setShown(true)} className="text-xs font-bold px-3 py-2 rounded-lg border bg-white">
                    {only ? '全選篩選稀有度' : '全選'}
                </button>
                <button onClick={() => setShown(false)} className="text-xs px-3 py-2 rounded-lg border bg-white">
                    {only ? '全不選篩選稀有度' : '全不選'}
                </button>
            </div>
            {rarities.length > 1 && (
                <div className="flex flex-wrap items-center gap-1.5 text-xs">
                    <span className="text-gray-500">只看</span>
                    {rarities.map((r) => (
                        <button
                            key={r}
                            onClick={() => toggleOnly(r)}
                            aria-pressed={!!only?.has(r)}
                            className={`px-2.5 py-1 rounded-full border ${only?.has(r) ? 'bg-slate-800 border-slate-800 text-white font-bold' : 'bg-white'}`}
                        >
                            {r}
                        </button>
                    ))}
                    {only && (
                        <button onClick={() => setOnly(null)} className="underline text-gray-500 ml-1">
                            清除
                        </button>
                    )}
                </div>
            )}

            <ul className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-6 gap-2">
                {shown.map((c) => {
                    const onCount = c.skus.filter((s) => selected.has(s.id)).length
                    const allOn = onCount === c.skus.length
                    return (
                        <li
                            key={c.id}
                            className={`bg-white rounded-xl p-1.5 space-y-1 shadow-sm ${onCount > 0 ? 'ring-2 ring-emerald-600' : 'opacity-60'}`}
                        >
                            <button
                                onClick={() => onChange(toggleCard(selected, c))}
                                aria-pressed={allOn}
                                aria-label={`${c.cardNumber} ${allOn ? '取消整張卡' : '整張卡都賣'}`}
                                className="relative block w-full aspect-[59/86] rounded-md overflow-hidden bg-slate-200 text-[10px] text-slate-600 font-bold"
                            >
                                {c.imageUrl ? (
                                    // eslint-disable-next-line @next/next/no-img-element
                                    <img src={c.imageUrl} alt="" loading="lazy" className="w-full h-full object-cover" />
                                ) : (
                                    <span className="absolute inset-0 flex items-center justify-center p-1 text-center">{c.nameZh || c.name}</span>
                                )}
                                {onCount > 0 && (
                                    <span className="absolute top-1 right-1 w-5 h-5 rounded-full bg-emerald-600 text-white text-xs flex items-center justify-center">
                                        ✓
                                    </span>
                                )}
                            </button>
                            <p className="text-[10px] font-bold text-gray-700 truncate">{c.cardNumber}</p>
                            <p className="text-[10px] text-gray-500 truncate">{c.nameZh || c.name}</p>
                            <div className="flex flex-wrap gap-1">
                                {c.skus.map((s) => {
                                    const on = selected.has(s.id)
                                    return (
                                        <button
                                            key={s.id}
                                            onClick={() => onChange(toggleSku(selected, s.id))}
                                            aria-pressed={on}
                                            className={`text-[11px] px-2 py-1 rounded-full border ${
                                                on ? 'bg-emerald-50 border-emerald-300 text-emerald-800 font-bold' : 'border-dashed border-gray-400 text-gray-500'
                                            }`}
                                        >
                                            {s.rarity}
                                        </button>
                                    )
                                })}
                            </div>
                        </li>
                    )
                })}
            </ul>
            {shown.length === 0 && <p className="text-center text-sm text-gray-500 py-6">沒有符合的卡</p>}
        </div>
    )
}
