'use client'

import { useEffect, useState } from 'react'
import { notify } from '@/app/_components/dialog'
import type { RutenItem } from '@/lib/ruten/ruten'
import { MAX_STOCK_QTY } from '@/lib/sale/sale-input'
import { isSingleVariant } from '@/lib/box/category'
import { allotLimit, type InventoryOp } from '@/lib/inventory/inventory-math'
import { parseRestockDrafts, useInventoryBatch } from './use-inventory-batch'

// 露天／庫存頁的庫存區塊與品項操作（撥給露天、撥回、記賣出、更正已賣、補貨、扣減）
// 規則與上限都在 lib/inventory/inventory-math（伺服器在交易裡再算一次，這裡只是先擋明顯超過的）

// 伺服器回傳的庫存張數（lib/inventory/inventory inventoryView）；available 已夾在 0 以上
export type StockView = {
    skuId: number
    leftover: number
    onHand: number
    ruten: number
    sold: number
    shop: number // 群內現貨已賣
    available: number
    inPreorder: boolean
    pending: boolean
    leftoverUsable: boolean
    exportedAt: string | null
}
export type StockItem = RutenItem & { stock: StockView }

export const hasStock = (s: StockView) => s.leftover > 0 || s.onHand > 0 || s.ruten > 0 || s.sold > 0

const itemLabel = (i: RutenItem, itemMode: boolean) => `${i.cardNumber}${itemMode && isSingleVariant(i.rarity) ? '' : ` ${i.rarity}`}`

// 每種操作最多幾張（0 = 不能做）
function limitOf(kind: InventoryOp['kind'], s: StockView) {
    const raw = { leftover: s.leftover, onHand: s.onHand, ruten: s.ruten, sold: s.sold, shop: s.shop }
    switch (kind) {
        case 'allot':
            return s.pending ? 0 : allotLimit(raw, s.leftoverUsable)
        case 'return':
        case 'sold':
            return s.ruten
        case 'unsell':
            return s.sold
        case 'restock':
            return Math.max(0, MAX_STOCK_QTY - s.onHand)
        case 'deduct':
            return Math.max(0, Math.min(s.onHand, s.available))
    }
}

const OPS: { kind: InventoryOp['kind']; label: string; hint: (s: StockView, unit: string) => string }[] = [
    {
        kind: 'allot',
        label: '追加撥出',
        hint: (s, u) =>
            s.pending
                ? '預購還沒公布配卡，預購裡的卡先不能撥給露天'
                : s.exportedAt
                  ? `不導出 CSV，記得到露天後台改數量`
                  : `沒建過賣場的建議用下方「導出露天」，會一起產生 CSV${s.leftoverUsable ? '' : `；預購剩卡要等價格定版才能撥`}（${u}）`,
    },
    { kind: 'return', label: '撥回', hint: (s, u) => `在露天 ${s.ruten} ${u}；全部撥回會清掉導出標記` },
    { kind: 'sold', label: '記露天賣出', hint: () => '露天會自己扣數量，這裡只記到系統；在露天賣光會清掉「已上架」，之後可以再導出' },
    { kind: 'unsell', label: '更正露天已賣', hint: (s, u) => `已賣 ${s.sold} ${u}；記錯時用，張數回到在露天（標回已上架）` },
    { kind: 'restock', label: '補貨 ＋N', hint: () => '手上現貨增加（不是這次預購開出的卡）' },
    { kind: 'deduct', label: '扣減 −N', hint: () => '手上現貨減少；手上現貨與還能賣都不能小於 0' },
]

export function InventoryDialog({
    item,
    api,
    itemMode,
    initialOp,
    onDone,
    onClose,
}: {
    item: StockItem
    api: string
    itemMode: boolean
    initialOp?: InventoryOp['kind']
    onDone: (stock: StockView) => void
    onClose: () => void
}) {
    const unit = itemMode ? '件' : '張'
    const s = item.stock
    const [kind, setKind] = useState<InventoryOp['kind']>(initialOp ?? (s.ruten > 0 ? 'sold' : 'restock'))
    const [qty, setQty] = useState('1')
    const [busy, setBusy] = useState(false)
    const limit = limitOf(kind, s)
    const n = Number(qty)
    const valid = Number.isInteger(n) && n >= 1 && n <= limit

    useEffect(() => {
        const onKey = (e: KeyboardEvent) => e.key === 'Escape' && !busy && onClose()
        window.addEventListener('keydown', onKey)
        return () => window.removeEventListener('keydown', onKey)
    }, [busy, onClose])

    const submit = async () => {
        if (!valid) return
        setBusy(true)
        try {
            const data = await fetch(api, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ op: kind, skuId: item.skuId, qty: n }),
            }).then((r) => r.json())
            if (!data.success) throw new Error(data.error)
            onDone(data.stock)
        } catch (e) {
            await notify(`沒有存到：${e instanceof Error ? e.message : '請確認網路狀態'}`)
        } finally {
            setBusy(false)
        }
    }

    const nums: [string, number][] = [
        ...(s.inPreorder ? [['預購剩卡', s.leftover] as [string, number]] : []),
        ['手上現貨', s.onHand],
        ['在露天', s.ruten],
        ['露天已賣', s.sold],
        ['還能賣', s.available],
    ]

    return (
        <div className="fixed inset-0 z-30 bg-black/40 flex items-end sm:items-center justify-center p-4" role="dialog" aria-modal="true">
            <div className="bg-white rounded-2xl shadow-xl w-full max-w-sm p-5 space-y-3 max-h-[90vh] overflow-y-auto">
                <div>
                    <h2 className="font-bold text-slate-800">{itemLabel(item, itemMode)}</h2>
                    <p className="text-xs text-gray-500">{item.name}</p>
                </div>
                <div className="grid grid-cols-5 gap-1 text-center text-[11px] bg-gray-50 rounded-lg p-2">
                    {nums.map(([label, v]) => (
                        <div key={label}>
                            <div className="text-gray-500">{label}</div>
                            <div className={`text-base font-bold ${label === '還能賣' ? 'text-slate-900' : 'text-slate-600'}`}>{v}</div>
                        </div>
                    ))}
                </div>
                <div className="space-y-1">
                    {OPS.map((op) => {
                        const max = limitOf(op.kind, s)
                        return (
                            <label
                                key={op.kind}
                                className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-sm ${kind === op.kind ? 'border-sky-500 bg-sky-50' : 'border-gray-200'} ${max === 0 ? 'opacity-50' : ''}`}
                            >
                                <input type="radio" name="inventory-op" checked={kind === op.kind} disabled={max === 0} onChange={() => setKind(op.kind)} className="mt-1" />
                                <span className="flex-1">
                                    <span className="font-bold">{op.label}</span>
                                    {max > 0 && op.kind !== 'restock' && <span className="text-xs text-gray-500">（最多 {max} {unit}）</span>}
                                    <span className="block text-[11px] text-gray-500">{op.hint(s, unit)}</span>
                                </span>
                            </label>
                        )
                    })}
                </div>
                <div className="flex items-center justify-between gap-3">
                    <span className="text-sm text-gray-600">{OPS.find((o) => o.kind === kind)?.label} 幾{unit}</span>
                    <span className="inline-flex items-center border rounded-lg overflow-hidden">
                        <button type="button" className="w-10 h-10 text-lg text-gray-600" onClick={() => setQty(String(Math.max(1, (Number(qty) || 1) - 1)))} aria-label="減一">
                            −
                        </button>
                        <input
                            type="number"
                            inputMode="numeric"
                            min={1}
                            max={limit}
                            value={qty}
                            onChange={(e) => setQty(e.target.value)}
                            aria-label="張數"
                            className="w-16 h-10 text-center border-x text-base"
                        />
                        <button type="button" className="w-10 h-10 text-lg text-gray-600" onClick={() => setQty(String(Math.min(limit, (Number(qty) || 0) + 1)))} aria-label="加一">
                            ＋
                        </button>
                    </span>
                </div>
                {qty !== '' && !valid && <p className="text-xs text-amber-700">{limit === 0 ? '這個操作現在不能做' : `請填 1 ~ ${limit} 的整數`}</p>}
                <div className="flex gap-2">
                    <button type="button" onClick={onClose} disabled={busy} className="flex-1 border border-slate-300 text-slate-700 py-2.5 rounded-lg font-bold text-sm">
                        取消
                    </button>
                    <button type="button" onClick={() => void submit()} disabled={busy || !valid} className="flex-1 bg-sky-600 text-white py-2.5 rounded-lg font-bold text-sm disabled:opacity-40">
                        {busy ? '處理中...' : '確定'}
                    </button>
                </div>
            </div>
        </div>
    )
}

// 庫存區塊：每個品項的預購剩卡、手上現貨、在露天、露天已賣、還能賣，點一列開操作
export function InventoryPanel({
    items,
    itemMode,
    readOnly,
    onOpen,
    api,
    onSaved,
}: {
    items: StockItem[]
    itemMode: boolean
    readOnly: boolean
    onOpen: (item: StockItem, op?: InventoryOp['kind']) => void
    api: string
    onSaved: () => Promise<void>
}) {
    const unit = itemMode ? '件' : '張'
    const [query, setQuery] = useState('')
    const [all, setAll] = useState(false)
    const batch = useInventoryBatch({ api, items, unit, onSaved })
    const q = query.trim().toLowerCase()
    const matches = (i: StockItem) => !q || i.cardNumber.toLowerCase().includes(q) || i.name.toLowerCase().includes(q) || i.nameJp.toLowerCase().includes(q)
    // 批次撥回只列在露天 > 0 的；批次補貨列全部；平常只列有庫存的（勾「列出全部」或搜尋才列全部）
    const shown = items.filter(
        (i) =>
            matches(i) &&
            (batch.mode === 'return' ? i.stock.ruten > 0 : batch.mode === 'restock' || batch.mode === 'price' || all || q || hasStock(i.stock))
    )
    const anyOnRuten = items.some((i) => i.stock.ruten > 0)
    const anyShop = items.some((i) => i.stock.shop > 0)
    const allShownPicked = shown.length > 0 && shown.every((i) => batch.picked[i.skuId])
    const sum = (f: (s: StockView) => number) => items.reduce((n, i) => n + f(i.stock), 0)
    const anyPreorder = items.some((i) => i.stock.inPreorder)

    return (
        <section className="bg-white rounded-xl shadow-sm border border-slate-200 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-bold text-sm text-slate-700">📦 庫存</h2>
                {!readOnly && !batch.mode && (
                    <div className="flex gap-2">
                        <button
                            type="button"
                            onClick={() => void batch.enter('return')}
                            disabled={!anyOnRuten}
                            title={anyOnRuten ? undefined : '這盒沒有在露天的品項'}
                            className="border rounded-lg px-2.5 py-1.5 text-xs text-slate-700 disabled:opacity-40"
                        >
                            批次撥回
                        </button>
                        <button type="button" onClick={() => void batch.enter('restock')} className="border rounded-lg px-2.5 py-1.5 text-xs text-slate-700">
                            批次補貨
                        </button>
                        <button type="button" onClick={() => void batch.enter('price')} className="border rounded-lg px-2.5 py-1.5 text-xs text-slate-700">
                            設定現貨價
                        </button>
                    </div>
                )}
            </div>
            {batch.mode && (
                <p className="text-xs bg-sky-50 text-sky-900 rounded-lg px-3 py-2">
                    {batch.mode === 'return'
                        ? `批次撥回：勾選要從露天收回的品項（每項全部撥回，導出標記一起清掉）。`
                        : batch.mode === 'price'
                          ? `設定現貨價：群友在群內現貨買的價格。空白 = 沿用群友價（灰字）${itemMode ? '；周邊沒有群友價，要填了才賣' : ''}。改價只影響之後的下單，也會成為露天公式的基準價。`
                          : `批次補貨：在要補的品項填張數（1 ~ 999），最後按一次儲存。要扣減請用一般模式那一列的 ⋯。`}
                </p>
            )}
            <div className="flex flex-wrap gap-2 text-xs">
                {[
                    ['還能賣', sum((s) => s.available)],
                    ['在露天', sum((s) => s.ruten)],
                    ['露天已賣', sum((s) => s.sold)],
                    ...(anyShop ? [['群內已賣', sum((s) => s.shop)] as const] : []),
                    ['手上現貨', sum((s) => s.onHand)],
                ].map(([label, v]) => (
                    <span key={label} className="bg-gray-100 rounded-lg px-2.5 py-1">
                        {label} <b className="text-sm">{v}</b>
                    </span>
                ))}
            </div>
            <div className="flex items-center gap-2">
                <input
                    type="search"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder={itemMode ? '搜尋商品名稱' : '搜尋卡號後幾碼或卡名'}
                    aria-label="搜尋品項"
                    className="flex-1 min-w-0 border rounded-lg px-3 py-2 text-base sm:text-sm"
                />
                {batch.mode === 'return' ? (
                    <label className="flex items-center gap-1 text-xs text-gray-600 shrink-0">
                        <input type="checkbox" checked={allShownPicked} onChange={() => batch.toggleAll(shown)} disabled={shown.length === 0} />
                        {q ? `全選篩選結果（${shown.length} 項）` : `全選在露天（${shown.length} 項）`}
                    </label>
                ) : (
                    !batch.mode && (
                        <label className="flex items-center gap-1 text-xs text-gray-600 shrink-0">
                            <input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} />
                            列出全部
                        </label>
                    )
                )}
            </div>
            {shown.length === 0 ? (
                <p className="text-xs text-gray-400 text-center py-4">
                    {items.length === 0 ? '型錄裡還沒有品項。' : `目前沒有庫存。手上有現貨的話，勾「列出全部」或搜尋品項，點那一列補貨。`}
                </p>
            ) : (
                <div className="overflow-x-auto -mx-4 px-4">
                    <table className="w-full text-xs min-w-[520px]">
                        <thead>
                            <tr className="text-gray-500 border-b">
                                {batch.mode === 'return' && <th />}
                                <th className="text-left font-normal py-1.5">品項</th>
                                {anyPreorder && <th className="text-right font-normal">預購剩卡</th>}
                                <th className="text-right font-normal">手上現貨</th>
                                <th className="text-right font-normal">在露天</th>
                                <th className="text-right font-normal">露天已賣</th>
                                {anyShop && <th className="text-right font-normal">群內已賣</th>}
                                <th className="text-right font-normal">還能賣</th>
                                <th className="text-right font-normal">{batch.mode === 'restock' ? '補' : batch.mode === 'price' ? '現貨價' : ''}</th>
                            </tr>
                        </thead>
                        <tbody>
                            {shown.map((i) => {
                                const add = batch.mode === 'restock' ? parseRestockDrafts({ [i.skuId]: batch.drafts[i.skuId] ?? '' }).total : 0
                                return (
                                <tr key={i.skuId} className="border-b border-gray-50">
                                    {batch.mode === 'return' && (
                                        <td className="pr-2">
                                            <input type="checkbox" checked={!!batch.picked[i.skuId]} onChange={() => batch.toggle(i.skuId)} aria-label={`撥回 ${itemLabel(i, itemMode)}`} />
                                        </td>
                                    )}
                                    <td className="py-1.5 pr-2">
                                        <span className="font-medium">{itemLabel(i, itemMode)}</span>
                                        <span className="block text-[10px] text-gray-400 truncate max-w-[12rem]">{i.name}</span>
                                        {i.stock.pending && <span className="inline-block mt-0.5 rounded-full bg-amber-100 text-amber-800 px-1.5 text-[10px]">預購還沒公布配卡</span>}
                                        {batch.mode !== 'price' && <ShopPriceText item={i} />}
                                    </td>
                                    {anyPreorder && <td className="text-right tabular-nums">{i.stock.inPreorder ? i.stock.leftover : '—'}</td>}
                                    <td className="text-right tabular-nums">{add ? `${i.stock.onHand} → ${i.stock.onHand + add}` : i.stock.onHand}</td>
                                    <td className="text-right tabular-nums">{i.stock.ruten}</td>
                                    <td className="text-right tabular-nums">{i.stock.sold}</td>
                                    {anyShop && <td className="text-right tabular-nums">{i.stock.shop}</td>}
                                    <td className="text-right tabular-nums font-bold text-sm">{add ? `${i.stock.available} → ${i.stock.available + add}` : i.stock.available}</td>
                                    <td className="text-right pl-2">
                                        {batch.mode === 'price' ? (
                                            <input
                                                type="text"
                                                inputMode="numeric"
                                                value={batch.drafts[i.skuId] ?? ''}
                                                onChange={(e) => batch.setDraft(i.skuId, e.target.value)}
                                                placeholder={i.groupPrice === null ? '未定' : String(i.groupPrice)}
                                                aria-label={`現貨價 ${itemLabel(i, itemMode)}`}
                                                className="w-20 border rounded-lg px-2 py-1.5 text-right text-base sm:text-xs placeholder:text-gray-300"
                                            />
                                        ) : batch.mode === 'restock' ? (
                                            <input
                                                type="text"
                                                inputMode="numeric"
                                                value={batch.drafts[i.skuId] ?? ''}
                                                onChange={(e) => batch.setDraft(i.skuId, e.target.value)}
                                                placeholder="+"
                                                aria-label={`補貨 ${itemLabel(i, itemMode)}`}
                                                className="w-16 border rounded-lg px-2 py-1.5 text-right text-base sm:text-xs"
                                            />
                                        ) : (
                                            !readOnly &&
                                            !batch.mode && (
                                                <button type="button" onClick={() => onOpen(i)} className="border rounded-lg px-2.5 py-1.5 text-slate-700" aria-label={`調整 ${itemLabel(i, itemMode)} 的庫存`}>
                                                    ⋯
                                                </button>
                                            )
                                        )}
                                    </td>
                                </tr>
                                )
                            })}
                        </tbody>
                    </table>
                </div>
            )}
            <p className="text-[10px] text-gray-400">
                還能賣 ＝ {anyPreorder ? '預購剩卡 ＋ ' : ''}手上現貨 − 在露天 − 露天已賣 − 群內已賣（{unit}）。群內現貨和露天共用這份庫存：撥給露天的群內就買不到。
            </p>
            {batch.mode && (
                <div className="sticky bottom-0 -mx-4 px-4 py-2.5 bg-white border-t border-slate-200 flex items-center justify-between gap-2">
                    <span className="text-xs text-gray-700">
                        {batch.mode === 'return'
                            ? `已勾 ${batch.pickedItems.length} 項，共 ${batch.returnTotal} ${unit}`
                            : batch.mode === 'price'
                              ? batch.prices.invalid > 0
                                  ? `有 ${batch.prices.invalid} 格價格不對（要 0 以上的整數，空白 = 沿用群友價）`
                                  : `改了 ${batch.prices.changed.length} 項`
                              : batch.restock.invalid > 0
                              ? `有 ${batch.restock.invalid} 格張數不對（要 1 ~ 999 的整數）`
                              : `補 ${batch.restock.items.length} 項，共 ${batch.restock.total} ${unit}`}
                    </span>
                    <div className="flex gap-2 shrink-0">
                        <button type="button" onClick={() => void batch.exit()} disabled={batch.saving} className="border rounded-lg px-3 py-2 text-sm text-slate-700">
                            取消
                        </button>
                        <button
                            type="button"
                            onClick={() => void batch.submit()}
                            disabled={
                                batch.saving ||
                                (batch.mode === 'return'
                                    ? batch.pickedItems.length === 0
                                    : batch.mode === 'price'
                                      ? batch.prices.changed.length === 0 || batch.prices.invalid > 0
                                      : batch.restock.items.length === 0 || batch.restock.invalid > 0)
                            }
                            className="rounded-lg px-3 py-2 text-sm font-bold bg-slate-800 text-white disabled:opacity-40"
                        >
                            {batch.saving ? '儲存中…' : batch.mode === 'return' ? '撥回' : '儲存'}
                        </button>
                    </div>
                </div>
            )}
        </section>
    )
}

// 群內現貨價（品項名稱下的小字）：有現貨價用現貨價；沒有沿用群友價；都沒有就是群內現貨不賣
function ShopPriceText({ item }: { item: StockItem }) {
    if (item.shopPrice != null) return <span className="block text-[10px] text-violet-700">現貨價 ${item.shopPrice}</span>
    if (item.groupPrice !== null) return <span className="block text-[10px] text-gray-400">現貨價沿用群友價 ${item.groupPrice}</span>
    return <span className="block text-[10px] text-amber-700">沒有現貨價（群內現貨不賣）</span>
}

// 導出前確認每項撥出幾張（預設 = 能撥的全部）；導出就是撥出
export function ExportQtyDialog({
    items,
    itemMode,
    onConfirm,
    onCancel,
}: {
    items: StockItem[]
    itemMode: boolean
    onConfirm: (qty: Map<number, number>) => void
    onCancel: () => void
}) {
    const unit = itemMode ? '件' : '張'
    const [qty, setQty] = useState<Record<number, string>>(() => Object.fromEntries(items.map((i) => [i.skuId, String(i.qty)])))
    const valueOf = (i: StockItem) => Number(qty[i.skuId])
    const bad = items.some((i) => !Number.isInteger(valueOf(i)) || valueOf(i) < 1 || valueOf(i) > i.qty)
    const total = items.reduce((n, i) => n + (Number(qty[i.skuId]) || 0), 0)
    return (
        <div className="fixed inset-0 z-30 bg-black/40 flex items-end sm:items-center justify-center p-4" role="dialog" aria-modal="true">
            <div className="bg-white rounded-2xl shadow-xl w-full max-w-md p-5 space-y-3 max-h-[90vh] flex flex-col">
                <div>
                    <h2 className="font-bold text-slate-800">導出露天 {items.length} 項</h2>
                    <p className="text-xs text-gray-500">導出後這些{itemMode ? '數量' : '張數'}會算成「在露天」，群內現貨加購能買的同步變少。</p>
                </div>
                <div className="overflow-y-auto divide-y divide-gray-100 -mx-1 px-1">
                    {items.map((i) => (
                        <div key={i.skuId} className="flex items-center justify-between gap-2 py-2 text-sm">
                            <span className="min-w-0">
                                <span className="block truncate">{itemLabel(i, itemMode)}</span>
                                <span className="text-[11px] text-gray-500">
                                    最多 {i.qty} {unit}
                                </span>
                            </span>
                            <input
                                type="number"
                                inputMode="numeric"
                                min={1}
                                max={i.qty}
                                value={qty[i.skuId]}
                                onChange={(e) => setQty((p) => ({ ...p, [i.skuId]: e.target.value }))}
                                aria-label={`${itemLabel(i, itemMode)} 撥出${itemMode ? '數量' : '張數'}`}
                                className={`w-20 h-10 text-center border rounded-lg text-base ${!Number.isInteger(valueOf(i)) || valueOf(i) < 1 || valueOf(i) > i.qty ? 'border-amber-400 bg-amber-50' : ''}`}
                            />
                        </div>
                    ))}
                </div>
                <p className="text-[11px] text-gray-500 bg-gray-50 rounded-lg p-2">下載後沒有真的上傳到露天？之後在庫存區把那項「撥回」全部{itemMode ? '數量' : '張數'}，導出標記就會清掉。</p>
                {bad && <p className="text-xs text-amber-700">每項要填 1 到最多{itemMode ? '數量' : '張數'}之間的整數</p>}
                <div className="flex gap-2">
                    <button type="button" onClick={onCancel} className="flex-1 border border-slate-300 text-slate-700 py-2.5 rounded-lg font-bold text-sm">
                        取消
                    </button>
                    <button
                        type="button"
                        disabled={bad}
                        onClick={() => onConfirm(new Map(items.map((i) => [i.skuId, valueOf(i)])))}
                        className="flex-1 bg-orange-600 text-white py-2.5 rounded-lg font-bold text-sm disabled:opacity-40"
                    >
                        導出（{total} {unit}）
                    </button>
                </div>
            </div>
        </div>
    )
}
