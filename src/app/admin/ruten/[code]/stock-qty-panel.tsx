'use client'

import { useState } from 'react'
import { ask, notify } from '@/app/_components/dialog'
import type { RutenItem } from '@/lib/ruten/ruten'
import { MAX_STOCK_QTY } from '@/lib/sale/sale-input'

// 上架露天的「手上張數」：露天賣掉的扣掉、補貨加上（PATCH setQty，見 api/admin/boxes/[code]/ruten）
// - 預設收起來，只顯示目前合計；展開後每個品項一個輸入框（搜尋卡號 / 卡名）
// - 儲存時有導出過、張數減少的品項：問是不是露天賣掉的（是 → 露天那邊已經自動扣了，不用再提醒調整；否 → 照常提醒到露天改數量）
export default function StockQtyPanel({ items, api, onSaved }: { items: RutenItem[]; api: string; onSaved: () => Promise<void> }) {
    const [open, setOpen] = useState(false)
    const [drafts, setDrafts] = useState<Record<number, string>>({})
    const [query, setQuery] = useState('')
    const [busy, setBusy] = useState(false)

    const total = items.reduce((s, i) => s + i.qty, 0)
    const valueOf = (i: RutenItem) => drafts[i.skuId] ?? String(i.qty)
    const changed = items.filter((i) => drafts[i.skuId] !== undefined && drafts[i.skuId] !== String(i.qty))
    const bad = changed.some((i) => {
        const n = Number(drafts[i.skuId])
        return drafts[i.skuId] === '' || !Number.isInteger(n) || n < 0 || n > MAX_STOCK_QTY
    })
    const q = query.trim().toLowerCase()
    const shown = q ? items.filter((i) => i.cardNumber.toLowerCase().includes(q) || i.name.toLowerCase().includes(q)) : items

    const save = async () => {
        if (changed.length === 0 || bad) return
        const decreasedExported = changed.filter((i) => i.exportedAt && Number(drafts[i.skuId]) < i.qty)
        const soldOnRuten =
            decreasedExported.length > 0 &&
            (await ask(
                `有 ${decreasedExported.length} 個導出過的品項張數減少了。\n\n是露天賣掉的嗎？\n・是：露天那邊已經自動扣了，不用再到露天調整\n・不是（例如賣給別人、卡片損壞）：之後會提醒你到露天改數量`,
                { confirmText: '是露天賣掉的', cancelText: '不是' }
            ))
        setBusy(true)
        try {
            const data = await fetch(api, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ setQty: changed.map((i) => ({ skuId: i.skuId, qty: Number(drafts[i.skuId]) })), soldOnRuten }),
            }).then((r) => r.json())
            if (!data.success) throw new Error(data.error)
            setDrafts({})
            await onSaved()
        } catch (e) {
            console.error(e)
            await notify(`張數儲存失敗：${e instanceof Error ? e.message : '請確認網路狀態'}`)
        } finally {
            setBusy(false)
        }
    }

    return (
        <section className="bg-white rounded-xl shadow-sm border border-slate-200 p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
                <h2 className="font-bold text-sm text-slate-700">
                    📦 手上張數（共 {total} 張・{items.filter((i) => i.qty > 0).length} 項）
                </h2>
                <button type="button" onClick={() => setOpen((o) => !o)} className="text-xs font-bold underline text-slate-600">
                    {open ? '收起' : '調整張數'}
                </button>
            </div>
            {open && (
                <>
                    <p className="text-[11px] text-gray-500">露天賣掉的扣掉、補貨加上；0 張的品項不會導出。</p>
                    <input
                        type="search"
                        value={query}
                        onChange={(e) => setQuery(e.target.value)}
                        placeholder="搜尋卡號或卡名"
                        className="w-full text-sm border rounded-lg px-3 py-2 bg-gray-50"
                    />
                    <ul className="max-h-80 overflow-y-auto divide-y border rounded-lg">
                        {shown.map((i) => (
                            <li key={i.skuId} className="flex items-center gap-2 px-3 py-1.5">
                                <span className="flex-1 min-w-0 text-xs">
                                    <span className="font-bold">{i.cardNumber}</span> {i.rarity}
                                    <span className="block text-gray-500 truncate">{i.name}</span>
                                </span>
                                <input
                                    type="number"
                                    inputMode="numeric"
                                    min={0}
                                    max={MAX_STOCK_QTY}
                                    value={valueOf(i)}
                                    onChange={(e) => setDrafts((d) => ({ ...d, [i.skuId]: e.target.value }))}
                                    aria-label={`${i.cardNumber} ${i.rarity} 手上張數`}
                                    className={`w-16 text-right text-sm border rounded px-2 py-1 ${
                                        drafts[i.skuId] !== undefined && drafts[i.skuId] !== String(i.qty) ? 'bg-amber-50 border-amber-400' : ''
                                    }`}
                                />
                            </li>
                        ))}
                    </ul>
                    <div className="flex items-center justify-end gap-2">
                        {bad && <span className="text-xs text-amber-700">張數需為 0 ~ {MAX_STOCK_QTY} 的整數</span>}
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
                            {busy ? '儲存中...' : `💾 儲存張數${changed.length > 0 ? `（${changed.length} 項）` : ''}`}
                        </button>
                    </div>
                </>
            )}
        </section>
    )
}
