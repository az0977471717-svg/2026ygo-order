'use client'

import { useEffect, useRef, useState } from 'react'
import { ask, notify } from '@/app/_components/dialog'
import { fillByRarity, filterCards, MAX_QTY, parseQty, raritiesOf, type WizardCard } from './sell-rules'
import { isSingleVariant } from '@/lib/box/category'

// 直接上露天：填手上每個品項有幾張（0 = 不上架）；價格在下一步的露天導出頁設定
// 快速填寫：
// - ⚡ 依稀有度一次填（跟開盒配卡的依稀有度批次填同一套）：每個稀有度填每項幾張，空白 = 不動；
//   「只填還沒填的」不蓋掉改過的，「全部照這樣填」整個覆蓋；按了先確認幾項幾張
// - 點卡片那一列 = 多一張（手上一疊卡，看到一張點一下，不用對準 + 號）；長按 = 歸 0
// - 稀有度篩選：只看某個稀有度逐張改
// - 搜尋只打數字跳卡號：15 → JP015
export default function StepStock({
    cards,
    qty,
    onChange,
    itemMode = false,
}: {
    cards: WizardCard[]
    qty: Readonly<Record<number, number>>
    onChange: (next: Record<number, number>) => void
    itemMode?: boolean
}) {
    const unit = itemMode ? '件' : '張'
    const [query, setQuery] = useState('')
    const [rarity, setRarity] = useState<string | null>(null)
    const [onlyFilled, setOnlyFilled] = useState(false)
    const searched = filterCards(cards, query)
    const all = searched.flatMap((c) => c.skus.map((s) => ({ card: c, sku: s })))
    const rarities = raritiesOf(cards)
    const rows = all.filter(({ sku }) => (rarity === null || sku.rarity === rarity) && (!onlyFilled || (qty[sku.id] ?? 0) > 0))
    const set = (skuId: number, n: number) => onChange({ ...qty, [skuId]: Math.max(0, Math.min(MAX_QTY, n)) })
    // 依稀有度 / 規格一次填（周邊商品預設收起，直接逐項填數量更直覺）
    const [batchOpen, setBatchOpen] = useState(!itemMode)
    const [plan, setPlan] = useState<Record<string, string>>({})
    const planNumbers = Object.fromEntries(Object.entries(plan).filter(([, v]) => v !== '').map(([r, v]) => [r, parseQty(v)]))
    const applyPlan = async (onlyEmpty: boolean) => {
        const result = fillByRarity(cards, qty, planNumbers, onlyEmpty)
        if (result.items === 0) {
            await notify(onlyEmpty ? '照這個稀有度填法，品項都已經填了，沒有要改的。' : '照這個稀有度填法，沒有符合的品項。', { title: '沒有要填的' })
            return
        }
        const lines = Object.entries(planNumbers)
            .map(([r, n]) => `${r} 填 ${n}`)
            .join('、')
        const ok = await ask(`${onlyEmpty ? '只填還沒填的品項' : '全部照這樣填（會蓋掉已經填的）'}：\n${lines}\n\n共 ${result.items} 項、${result.total} ${unit}？`, {
            confirmText: '填入',
        })
        if (ok) onChange(result.next)
    }
    // 長按一列 = 歸 0（長按後放開不算多一張；滑動超過 10px 立即取消避免手機捲動誤歸 0）
    const press = useRef<{ timer: ReturnType<typeof setTimeout> | null; fired: boolean; x: number; y: number }>({
        timer: null,
        fired: false,
        x: 0,
        y: 0,
    })
    const [zeroedId, setZeroedId] = useState<number | null>(null)
    useEffect(() => {
        const ref = press.current
        return () => {
            if (ref.timer) clearTimeout(ref.timer)
        }
    }, [])
    const startPress = (skuId: number, e: React.PointerEvent) => {
        press.current.fired = false
        press.current.x = e.clientX
        press.current.y = e.clientY
        if (press.current.timer) clearTimeout(press.current.timer)
        press.current.timer = setTimeout(() => {
            press.current.fired = true
            set(skuId, 0)
            setZeroedId(skuId)
            setTimeout(() => setZeroedId((id) => (id === skuId ? null : id)), 1200)
            if (typeof navigator !== 'undefined' && 'vibrate' in navigator) navigator.vibrate?.(30)
        }, 600)
    }
    const movePress = (e: React.PointerEvent) => {
        if (!press.current.timer) return
        if (Math.hypot(e.clientX - press.current.x, e.clientY - press.current.y) > 10) endPress()
    }
    const endPress = () => {
        if (press.current.timer) clearTimeout(press.current.timer)
        press.current.timer = null
    }
    const countOf = (r: string) => cards.reduce((n, c) => n + c.skus.filter((s) => s.rarity === r).length, 0)
    const chip = (active: boolean) =>
        `text-xs px-2.5 py-1.5 rounded-full border ${active ? 'bg-slate-800 border-slate-800 text-white font-bold' : 'bg-white border-slate-300'}`

    return (
        <div className="space-y-3">
            <p className="text-xs text-gray-600">
                {itemMode
                    ? '填手上每個品項有幾件，0 的不上架。價格下一步在露天導出頁設定；數量之後也能在露天導出頁改。'
                    : '填手上每個品項有幾張，0 的不上架。價格下一步在露天導出頁設定（可以用公式或個別填）；張數之後也能在露天導出頁改。'}
            </p>
            <div className="flex flex-wrap items-center gap-2">
                <input
                    type="search"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder={itemMode ? '搜尋編號或商品名稱' : '搜尋卡號或卡名（打 15 跳到 JP015）'}
                    aria-label={itemMode ? '搜尋編號或商品名稱' : '搜尋卡號或卡名'}
                    className="flex-1 min-w-40 text-sm border rounded-lg px-3 py-2 bg-white"
                />
                <button onClick={() => setOnlyFilled((v) => !v)} aria-pressed={onlyFilled} className={chip(onlyFilled).replace('py-1.5', 'py-2')}>
                    {itemMode ? '只看有數量' : '只看有張數'}
                </button>
            </div>

            {/* ⚡ 依稀有度 / 規格一次填 */}
            {rarities.length > 0 && (
                <section className="bg-white rounded-xl shadow-sm border border-slate-200">
                    <button type="button" onClick={() => setBatchOpen((v) => !v)} aria-expanded={batchOpen} className="w-full flex items-center justify-between px-3 py-2.5 text-left">
                        <span className="text-sm font-bold text-slate-800">{itemMode ? '⚡ 依款式一次填' : '⚡ 依稀有度一次填'}</span>
                        <span className="text-xs text-gray-400">{batchOpen ? '收起 ▲' : '展開 ▼'}</span>
                    </button>
                    {batchOpen && (
                        <div className="border-t px-3 py-2 space-y-2">
                            <p className="text-[11px] text-gray-500">
                                {itemMode ? '依款式一次填入相同數量，再逐項微調。空白 = 不動。' : '一盒開完先照稀有度填「每項幾張」，再逐張改例外。空白 = 不動。'}
                            </p>
                            <ul className="divide-y">
                                {rarities.map((r) => {
                                    const v = plan[r] ?? ''
                                    const n = v === '' ? 0 : parseQty(v)
                                    const setV = (x: string) => setPlan((p) => ({ ...p, [r]: x }))
                                    return (
                                        <li key={r} className="flex items-center gap-2 py-1.5">
                                            <strong className="w-14 text-sm">{r}</strong>
                                            <span className="flex-1 text-[11px] text-gray-500">{countOf(r)} 項</span>
                                            <span className="flex items-center border rounded-lg">
                                                <button type="button" onClick={() => setV(n <= 1 ? '' : String(n - 1))} disabled={v === ''} aria-label={`${r} 少一張`} className="w-8 h-9 disabled:opacity-30">
                                                    −
                                                </button>
                                                <input
                                                    inputMode="numeric"
                                                    value={v}
                                                    placeholder="—"
                                                    onChange={(e) => setV(e.target.value === '' ? '' : String(parseQty(e.target.value)))}
                                                    aria-label={`${r} 每項幾張`}
                                                    className="w-9 h-9 text-center font-bold outline-none bg-transparent"
                                                />
                                                <button type="button" onClick={() => setV(String(Math.min(MAX_QTY, n + 1)))} aria-label={`${r} 多一張`} className="w-8 h-9">
                                                    +
                                                </button>
                                            </span>
                                        </li>
                                    )
                                })}
                            </ul>
                            <div className="flex gap-2">
                                <button
                                    type="button"
                                    onClick={() => applyPlan(true)}
                                    disabled={Object.keys(planNumbers).length === 0}
                                    className="flex-1 border border-slate-300 rounded-lg py-2 text-sm font-bold disabled:opacity-40"
                                >
                                    只填還沒填的
                                </button>
                                <button
                                    type="button"
                                    onClick={() => applyPlan(false)}
                                    disabled={Object.keys(planNumbers).length === 0}
                                    className="flex-1 bg-slate-800 text-white rounded-lg py-2 text-sm font-bold disabled:opacity-40"
                                >
                                    全部照這樣填
                                </button>
                            </div>
                        </div>
                    )}
                </section>
            )}

            {/* 稀有度 / 款式篩選：只看某個分類逐項改 */}
            {rarities.length > 1 && (
                <div className="flex flex-wrap gap-1.5" aria-label={itemMode ? '款式篩選' : '稀有度篩選'}>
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

            <p className="text-[11px] text-gray-500">
                {itemMode ? '點那一列 = 多一件（連點幾下就是幾件）；長按 = 歸 0' : '點卡片那一列 = 多一張（連點幾下就是幾張）；長按 = 歸 0'}
            </p>
            <ul className="space-y-1.5">
                {rows.map(({ card, sku }) => {
                    const n = qty[sku.id] ?? 0
                    const hideVariant = itemMode && isSingleVariant(sku.rarity)
                    return (
                        <li key={sku.id} className={`rounded-xl flex items-center gap-2.5 shadow-sm ${n > 0 ? 'bg-emerald-50' : 'bg-white opacity-80'}`}>
                            <button
                                type="button"
                                onClick={() => {
                                    if (press.current.fired) press.current.fired = false
                                    else set(sku.id, n + 1)
                                }}
                                onPointerDown={(e) => startPress(sku.id, e)}
                                onPointerMove={movePress}
                                onPointerUp={endPress}
                                onPointerLeave={endPress}
                                onPointerCancel={endPress}
                                onContextMenu={(e) => e.preventDefault()}
                                aria-label={`${card.cardNumber} ${sku.rarity} 多一${unit}（長按歸 0）`}
                                className="flex-1 min-w-0 flex items-center gap-2.5 p-2 text-left select-none [-webkit-touch-callout:none]"
                            >
                                <span className={`shrink-0 rounded overflow-hidden bg-slate-200 ${itemMode ? 'w-11 aspect-square' : 'w-9 aspect-[59/86]'}`}>
                                    {card.imageUrl && (
                                        // eslint-disable-next-line @next/next/no-img-element
                                        <img src={card.imageUrl} alt="" loading="lazy" className="w-full h-full object-cover" />
                                    )}
                                </span>
                                <span className="flex-1 min-w-0">
                                    <span className="block text-[11px] text-gray-500">
                                        {card.cardNumber}
                                        {zeroedId === sku.id && <span className="ml-1.5 text-amber-700 font-bold">已歸 0</span>}
                                    </span>
                                    <span className="block text-sm font-bold truncate">
                                        {hideVariant ? (
                                            card.nameZh || card.name
                                        ) : (
                                            <>
                                                {sku.rarity}
                                                <span className="ml-1.5 font-normal text-gray-600">{card.nameZh || card.name}</span>
                                            </>
                                        )}
                                    </span>
                                </span>
                            </button>
                            <div className="flex items-center border rounded-lg shrink-0 mr-2 bg-white">
                                <button onClick={() => set(sku.id, n - 1)} disabled={n === 0} aria-label={`少一${unit}`} className="w-9 h-10 text-lg disabled:opacity-30">
                                    −
                                </button>
                                <input
                                    inputMode="numeric"
                                    value={n === 0 ? '' : String(n)}
                                    placeholder="0"
                                    onChange={(e) => set(sku.id, parseQty(e.target.value))}
                                    aria-label={`${card.cardNumber} ${sku.rarity} 數量`}
                                    className="w-10 h-10 text-center font-bold outline-none bg-transparent"
                                />
                                <button onClick={() => set(sku.id, n + 1)} aria-label={`多一${unit}`} className="w-9 h-10 text-lg">
                                    +
                                </button>
                            </div>
                        </li>
                    )
                })}
            </ul>
            {rows.length === 0 && (
                <p className="text-center text-sm text-gray-500 py-6">{onlyFilled ? `還沒有填${itemMode ? '數量' : '張數'}的品項` : itemMode ? '沒有符合的商品' : '沒有符合的卡'}</p>
            )}
        </div>
    )
}
