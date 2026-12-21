'use client'

import { useEffect, useState } from 'react'
import { ask, notify } from '@/app/_components/dialog'
import type { RutenItem } from '@/lib/ruten/ruten'
import { MAX_STOCK_QTY } from '@/lib/sale/sale-input'
import { matchCard } from '@/app/admin/sell/[code]/sell-rules'
import { addByRarity, changeSummary, stepQty } from './stock-qty-rules'
import { isSingleVariant } from '@/lib/box/category'

// 上架露天的「手上張數」：露天賣掉的扣掉、補貨加上（PATCH setQty，見 api/admin/boxes/[code]/ruten）
// - 預設收起來，只顯示目前合計；展開後每個品項一個輸入框（搜尋卡號 / 卡名）
// - 每列 − / 數字 / ＋（露天賣掉一張按一下 −）；改過的列黃框、寫「原本 N」
// - 搜尋只打數字跳卡號（15 → JP015）、稀有度篩選、只看改過的
// - 📥 補貨：依稀有度每項「加」幾張（又開一盒時用，加在現有張數上）
// - 刻意沒有「全部照這樣填」（整批蓋掉）和「點整列多一張 / 長按歸 0」：張數已導出到露天，整批蓋掉、誤觸都容易跟露天對不起來
// - 儲存時有導出過、張數減少的品項：問是不是露天賣掉的（是 → 露天那邊已經自動扣了，不用再提醒調整；否 → 照常提醒到露天改數量）
export default function StockQtyPanel({
    items,
    api,
    onSaved,
    onDirtyChange,
    itemMode = false,
}: {
    items: RutenItem[]
    api: string
    onSaved: () => Promise<void>
    onDirtyChange?: (dirty: boolean) => void
    itemMode?: boolean
}) {
    const unit = itemMode ? '件' : '張'
    const qtyLabel = itemMode ? '數量' : '張數'
    const varLabel = itemMode ? '款式' : '稀有度'
    const [open, setOpen] = useState(false)
    const [drafts, setDrafts] = useState<Record<number, string>>({})
    const [query, setQuery] = useState('')
    const [busy, setBusy] = useState(false)
    const [soldDialog, setSoldDialog] = useState<number | null>(null) // 導出後減少張數的品項數；顯示三選一彈窗

    useEffect(() => {
        if (soldDialog === null) return
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') setSoldDialog(null)
        }
        window.addEventListener('keydown', onKey)
        return () => window.removeEventListener('keydown', onKey)
    }, [soldDialog])

    const total = items.reduce((s, i) => s + i.qty, 0)
    const valueOf = (i: RutenItem) => drafts[i.skuId] ?? String(i.qty)
    const changed = items.filter((i) => drafts[i.skuId] !== undefined && drafts[i.skuId] !== String(i.qty))
    const hasChanged = changed.length > 0
    useEffect(() => {
        onDirtyChange?.(hasChanged)
        return () => onDirtyChange?.(false)
    }, [hasChanged, onDirtyChange])
    const bad = changed.some((i) => {
        const n = Number(drafts[i.skuId])
        return drafts[i.skuId] === '' || !Number.isInteger(n) || n < 0 || n > MAX_STOCK_QTY
    })
    const [rarity, setRarity] = useState<string | null>(null)
    const [onlyChanged, setOnlyChanged] = useState(false)
    const [restockOpen, setRestockOpen] = useState(false)
    const [plan, setPlan] = useState<Record<string, string>>({})
    const rarities = [...new Set(items.map((i) => i.rarity))]
    const isChanged = (i: RutenItem) => drafts[i.skuId] !== undefined && drafts[i.skuId] !== String(i.qty)
    const shown = items.filter(
        (i) => matchCard({ cardNumber: i.cardNumber, name: i.name, nameZh: i.nameJp }, query) && (!rarity || i.rarity === rarity) && (!onlyChanged || isChanged(i))
    )
    const summary = changeSummary(items, drafts)
    const step = (i: RutenItem, delta: number) => setDrafts((d) => ({ ...d, [i.skuId]: stepQty(i, d, delta) }))

    // 補貨：依稀有度每項加幾張，先確認
    const planNumbers = Object.fromEntries(
        Object.entries(plan)
            .map(([r, v]) => [r, Number(v)] as const)
            .filter(([, n]) => Number.isInteger(n) && n > 0)
    )
    const restock = async () => {
        const result = addByRarity(items, drafts, planNumbers)
        if (result.items === 0) return
        const lines = Object.entries(planNumbers)
            .map(([r, n]) => `${r} 每項加 ${n} ${unit}（${items.filter((i) => i.rarity === r).length} 項）`)
            .join('\n')
        if (!(await ask(`${lines}\n\n共 ${result.items} 項、加 ${result.added} ${unit}？加完還要按「儲存${qtyLabel}」才算數。`, { title: '補貨', confirmText: '加上' }))) return
        setDrafts(result.next)
        setPlan({})
        setRestockOpen(false)
    }

    const submitSave = async (soldOnRuten: boolean) => {
        setSoldDialog(null)
        setBusy(true)
        try {
            const data = await fetch(api, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                // from：載入時的張數；伺服器把差額套在目前張數上，兩人同時調整不會互相蓋掉
                body: JSON.stringify({ setQty: changed.map((i) => ({ skuId: i.skuId, from: i.qty, qty: Number(drafts[i.skuId]) })), soldOnRuten }),
            }).then((r) => r.json())
            if (!data.success) throw new Error(data.error)
            setDrafts({})
            await onSaved()
            // 有其他人剛調過：告訴店長最後的張數
            if (data.message) await notify(data.message, { title: `已儲存${qtyLabel}` })
        } catch (e) {
            console.error(e)
            await notify(`${qtyLabel}儲存失敗：${e instanceof Error ? e.message : '請確認網路狀態'}`)
        } finally {
            setBusy(false)
        }
    }

    const save = async () => {
        if (changed.length === 0 || bad) return
        const decreasedExported = changed.filter((i) => i.exportedAt && Number(drafts[i.skuId]) < i.qty)
        if (decreasedExported.length > 0) {
            setSoldDialog(decreasedExported.length)
            return
        }
        await submitSave(false)
    }

    const zeroCount = items.filter((i) => i.qty === 0).length

    return (
        <section className="bg-white rounded-xl shadow-sm border border-slate-200 p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
                <h2 className="font-bold text-sm text-slate-700">
                    📦 手上{qtyLabel}（共 {total} {unit}・{items.filter((i) => i.qty > 0).length} 項）
                    {hasChanged && (
                        <span className="ml-1.5 text-[11px] bg-amber-100 text-amber-800 px-1.5 py-0.5 rounded">未存 {changed.length}</span>
                    )}
                </h2>
                <button type="button" onClick={() => setOpen((o) => !o)} className="text-xs font-bold underline text-slate-600">
                    {open ? '收起' : `調整${qtyLabel}`}
                </button>
            </div>
            {!open && zeroCount > 0 && (
                <p className="text-[11px] text-gray-500">
                    另有 {zeroCount} 項目前{qtyLabel}為 0（不會出現在下方列表，點「調整{qtyLabel}」填入後即可上架）
                </p>
            )}
            {open && (
                <>
                    <p className="text-[11px] text-gray-500">
                        露天賣掉的按 −、補貨按 ＋；改完按「儲存{qtyLabel}」才算數。0 {unit}的品項不會導出。
                    </p>

                    {/* 📥 補貨：依稀有度 / 款式每項加幾張/件 */}
                    <div className="border border-slate-200 rounded-lg">
                        <button type="button" onClick={() => setRestockOpen((o) => !o)} aria-expanded={restockOpen} className="w-full flex items-center justify-between px-3 py-2 text-left">
                            <span className="text-xs font-bold text-slate-700">📥 補貨：依{varLabel}每項加幾{unit}</span>
                            <span className="text-[11px] text-gray-400">{restockOpen ? '收起 ▲' : '展開 ▼'}</span>
                        </button>
                        {restockOpen && (
                            <div className="border-t px-3 py-2 space-y-2">
                                <p className="text-[11px] text-gray-500">
                                    {itemMode
                                        ? `新進貨時用：每個款式填「每項加幾件」，加在現有數量上（不會蓋掉）。空白 = 不動。`
                                        : '又開了一盒時用：每個稀有度填「每項加幾張」，加在現有張數上（不會蓋掉）。空白 = 不動。'}
                                </p>
                                <ul className="divide-y">
                                    {rarities.map((r) => (
                                        <li key={r} className="flex items-center gap-2 py-1.5 text-xs">
                                            <strong className="w-16 truncate">{r}</strong>
                                            <span className="flex-1 text-gray-500">{items.filter((i) => i.rarity === r).length} 項</span>
                                            <span className="text-gray-500">每項 ＋</span>
                                            <input
                                                inputMode="numeric"
                                                value={plan[r] ?? ''}
                                                placeholder="—"
                                                onChange={(e) => setPlan((p) => ({ ...p, [r]: e.target.value.replace(/\D/g, '') }))}
                                                aria-label={`${r} 每項加幾${unit}`}
                                                className="w-12 text-center text-sm border rounded px-1 py-1"
                                            />
                                        </li>
                                    ))}
                                </ul>
                                <button
                                    type="button"
                                    onClick={restock}
                                    disabled={Object.keys(planNumbers).length === 0}
                                    className="w-full bg-slate-800 text-white rounded-lg py-1.5 text-xs font-bold disabled:opacity-40"
                                >
                                    加上
                                </button>
                            </div>
                        )}
                    </div>

                    <div className="flex gap-2">
                        <input
                            type="search"
                            value={query}
                            onChange={(e) => setQuery(e.target.value)}
                            placeholder={itemMode ? '搜尋編號或商品名稱' : '搜尋卡號或卡名（打 15 跳到 JP015）'}
                            className="flex-1 min-w-0 text-sm border rounded-lg px-3 py-2 bg-gray-50"
                        />
                        <button
                            type="button"
                            onClick={() => setOnlyChanged((v) => !v)}
                            aria-pressed={onlyChanged}
                            className={`shrink-0 text-xs border rounded-lg px-2 ${onlyChanged ? 'bg-amber-100 border-amber-400 font-bold' : 'border-slate-300'}`}
                        >
                            只看改過的{summary.count > 0 && ` ${summary.count}`}
                        </button>
                    </div>
                    {rarities.length > 1 && (
                        <div className="flex flex-wrap gap-1.5" aria-label={`${varLabel}篩選`}>
                            {[null, ...rarities].map((r) => (
                                <button
                                    key={r ?? 'all'}
                                    type="button"
                                    onClick={() => setRarity(r === rarity ? null : r)}
                                    aria-pressed={rarity === r}
                                    className={`text-[11px] px-2 py-0.5 rounded-full border ${rarity === r ? 'bg-slate-800 text-white border-slate-800' : 'border-slate-300 text-slate-600'}`}
                                >
                                    {r ?? '全部'} {r ? items.filter((i) => i.rarity === r).length : items.length}
                                </button>
                            ))}
                        </div>
                    )}
                    {shown.length === 0 && <p className="text-xs text-gray-400 text-center py-3">沒有符合的品項</p>}
                    <ul className="max-h-80 overflow-y-auto divide-y border rounded-lg">
                        {shown.map((i) => (
                            <li key={i.skuId} className="flex items-center gap-2 px-3 py-1.5">
                                <span className="flex-1 min-w-0 text-xs">
                                    <span className="font-bold">{i.cardNumber}</span>
                                    {!(itemMode && isSingleVariant(i.rarity)) && ` ${i.rarity}`}
                                    <span className="block text-gray-500 truncate">
                                        {i.name}
                                        {isChanged(i) && <span className="text-amber-700">　原本 {i.qty}</span>}
                                    </span>
                                </span>
                                <span className={`flex items-center border rounded-lg ${isChanged(i) ? 'bg-amber-50 border-amber-400' : 'border-slate-300'}`}>
                                    <button
                                        type="button"
                                        onClick={() => step(i, -1)}
                                        disabled={(Number(valueOf(i)) || 0) <= 0}
                                        aria-label={`${i.cardNumber} ${i.rarity} 少一${unit}`}
                                        className="w-8 h-8 text-base disabled:opacity-30"
                                    >
                                        −
                                    </button>
                                    <input
                                        inputMode="numeric"
                                        value={valueOf(i)}
                                        onChange={(e) => setDrafts((d) => ({ ...d, [i.skuId]: e.target.value }))}
                                        aria-label={`${i.cardNumber} ${i.rarity} 手上${qtyLabel}`}
                                        className="w-10 h-8 text-center text-sm font-bold bg-transparent outline-none"
                                    />
                                    <button type="button" onClick={() => step(i, 1)} aria-label={`${i.cardNumber} ${i.rarity} 多一${unit}`} className="w-8 h-8 text-base">
                                        ＋
                                    </button>
                                </span>
                            </li>
                        ))}
                    </ul>
                    <div className="flex items-center justify-end gap-2">
                        {bad && <span className="text-xs text-amber-700">{qtyLabel}需為 0 ~ {MAX_STOCK_QTY} 的整數</span>}
                        {changed.length > 0 && (
                            <button type="button" onClick={() => setDrafts({})} disabled={busy} className="text-xs underline text-gray-500">
                                還原
                            </button>
                        )}
                        <button
                            type="button"
                            onClick={save}
                            disabled={busy || changed.length === 0 || bad}
                            className="text-xs bg-slate-800 text-white px-3 py-1.5 rounded font-bold disabled:opacity-40"
                        >
                            {busy
                                ? '儲存中...'
                                : `💾 儲存${qtyLabel}${
                                      summary.count > 0
                                          ? `（${summary.count} 項${summary.minus > 0 ? `：−${summary.minus}` : ''}${summary.plus > 0 ? `${summary.minus > 0 ? '、' : '：'}＋${summary.plus}` : ''}）`
                                          : ''
                                  }`}
                        </button>
                    </div>
                </>
            )}
            {soldDialog !== null && (
                <div className="fixed inset-0 z-30 bg-black/40 flex items-end sm:items-center justify-center p-4" role="dialog" aria-modal="true">
                    <div className="bg-white rounded-2xl shadow-xl w-full max-w-sm p-5 space-y-3">
                        <h2 className="font-bold text-slate-800">是露天賣掉的嗎？</h2>
                        <p className="text-xs text-gray-600 leading-relaxed">
                            有 {soldDialog} 個導出過的品項{qtyLabel}減少了。
                            <br />
                            ・<strong>是露天賣掉的</strong>：露天那邊已經自動扣了，不用再到露天調整
                            <br />
                            ・<strong>不是</strong>（例如賣給別人、商品損壞）：之後會提醒你到露天改數量
                        </p>
                        <button onClick={() => void submitSave(true)} className="w-full bg-slate-800 text-white py-2.5 rounded-lg font-bold text-sm">
                            是露天賣掉的
                        </button>
                        <button onClick={() => void submitSave(false)} className="w-full border border-slate-300 text-slate-700 py-2.5 rounded-lg font-bold text-sm">
                            不是（之後提醒到露天改）
                        </button>
                        <button onClick={() => setSoldDialog(null)} className="w-full text-xs text-gray-500 underline py-1">
                            取消（不儲存）
                        </button>
                    </div>
                </div>
            )}
        </section>
    )
}
