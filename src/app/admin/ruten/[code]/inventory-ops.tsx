'use client'

import { useEffect, useRef, useState } from 'react'
import { notify } from '@/app/_components/dialog'
import type { RutenItem } from '@/lib/ruten/ruten'
import { MAX_STOCK_QTY } from '@/lib/sale/sale-input'
import { isSingleVariant } from '@/lib/box/category'
import { needsQty, sellLimit, type InventoryOp } from '@/lib/inventory/inventory-math'
import { parseRestockDrafts, useInventoryBatch } from './use-inventory-batch'

// 露天／庫存頁的庫存區塊與品項操作（共用池：群內與露天共用同一份目前剩餘）
// - 每一列：露天賣出 −1（一鍵）、賣出 N…、＋補貨；⋯ 裡扣減、更正露天賣出、清除導出標記
// - 群友買走後目前剩餘比導出張數少：提醒去露天調整數量，按「已調整」消掉提醒
// 規則與上限都在 lib/inventory/inventory-math（伺服器在交易裡再算一次，這裡只是先擋明顯超過的）

// 伺服器回傳的庫存張數（lib/inventory/inventory inventoryView）；available 已夾在 0 以上
export type StockView = {
    skuId: number
    leftover: number
    onHand: number
    lost: number // 剩卡損耗（扣減超過手上現貨的部分）
    sold: number
    shop: number // 群內現貨已賣
    listed: number // 導出張數（露天上掛的）
    available: number // 庫存（畫面只叫庫存；不分預購剩卡、手上現貨）
    needsAdjust: boolean // 庫存比導出張數少：要去露天下修
    inPreorder: boolean
    pending: boolean
    leftoverUsable: boolean
    exportedAt: string | null
}
export type StockItem = RutenItem & { stock: StockView }

export const hasStock = (s: StockView) => s.leftover > 0 || s.onHand > 0 || s.listed > 0 || s.sold > 0 || s.shop > 0

const itemLabel = (i: RutenItem, itemMode: boolean) => `${i.cardNumber}${itemMode && isSingleVariant(i.rarity) ? '' : ` ${i.rarity}`}`
const shortDate = (iso: string) => new Date(iso).toLocaleDateString('zh-TW', { month: 'numeric', day: 'numeric' })

// 每種操作最多幾張（0 = 不能做）；清除導出標記沒有張數，能做回 1
function limitOf(kind: InventoryOp['kind'], s: StockView) {
    switch (kind) {
        case 'sold':
            if (s.pending) return 0
            return sellLimit({ leftover: s.leftover, onHand: s.onHand, lost: s.lost, sold: s.sold, shop: s.shop, listed: s.listed }, s.leftoverUsable)
        case 'unsell':
            return s.sold
        case 'restock':
            return Math.max(0, MAX_STOCK_QTY - s.onHand)
        case 'deduct':
            return s.available
        case 'adjusted':
            return s.needsAdjust ? 1 : 0
        case 'unlist':
            return s.exportedAt ? 1 : 0
    }
}

// 能不能選這個操作：有上限的看上限；露天賣出剩 0 也能選（會說明撞單），預購還沒公布配卡不行
const usable = (kind: InventoryOp['kind'], s: StockView) => limitOf(kind, s) > 0 || (kind === 'sold' && !s.pending)
// 指定的操作能用就用，否則依序選第一個能用的（⋯ 進來：更正露天賣出 → 清除導出標記 → 露天賣出 → 補貨）
function firstUsable(s: StockView, initialOp?: InventoryOp['kind']): InventoryOp['kind'] {
    if (initialOp && usable(initialOp, s)) return initialOp
    return (['unsell', 'unlist', 'sold', 'restock', 'deduct'] as const).find((k) => usable(k, s)) ?? 'restock'
}

const DEDUCT_REASONS = ['損壞', '遺失', '自用']

const OPS: { kind: InventoryOp['kind']; label: string; hint: (s: StockView, unit: string) => string }[] = [
    {
        kind: 'sold',
        label: '露天賣出',
        hint: (s, u) =>
            s.pending
                ? '預購還沒公布配卡，預購裡的卡先不能記露天賣出'
                : `庫存${s.exportedAt ? '和露天掛的' : ''}一起扣；庫存 0 ${u}還要記，可能是和群內撞單${s.leftoverUsable ? '' : '（開盒剩卡要等價格定版才能賣）'}`,
    },
    {
        kind: 'restock',
        label: '補貨 ＋N',
        hint: (s) => (s.inPreorder ? '庫存增加。開盒開出的卡公布配卡後會自動進庫存，這裡只補盒子以外另外收的卡' : '庫存增加（另外收來的卡）'),
    },
    { kind: 'deduct', label: '扣減 −N', hint: (s) => (s.available > 0 ? '庫存減少（壞了、遺失、自用）' : '庫存 0，沒有可以扣的') },
    { kind: 'unsell', label: '更正露天賣出', hint: (s, u) => `已賣 ${s.sold} ${u}；記錯時用，庫存加回${s.exportedAt ? '，露天掛的也加回' : ''}` },
    { kind: 'unlist', label: '清除導出標記', hint: () => '露天賣場下架了、或下載後沒真的上傳；庫存不變，之後導出會預設勾選' },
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
    // 一開始選的操作：指定的能用就用，不能用（例如手上現貨 0 時的扣減）就選第一個能用的
    const [kind, setKind] = useState<InventoryOp['kind']>(() => firstUsable(s, initialOp))
    const [qty, setQty] = useState('1')
    const [busy, setBusy] = useState(false)
    const [reason, setReason] = useState('') // 扣減原因（選填）
    const limit = limitOf(kind, s)
    const withQty = needsQty(kind)
    const n = withQty ? Number(qty) : 0
    // 露天賣出剩 0 張（沒在預購裡）仍可送出：伺服器回撞單的處理說明
    const soldAtZero = kind === 'sold' && limit === 0 && !s.pending
    const valid = withQty ? Number.isInteger(n) && n >= 1 && (n <= limit || soldAtZero) : limit > 0

    useEffect(() => {
        const onKey = (e: KeyboardEvent) => e.key === 'Escape' && !busy && onClose()
        window.addEventListener('keydown', onKey)
        return () => window.removeEventListener('keydown', onKey)
    }, [busy, onClose])

    const submit = async () => {
        if (!valid || busy) return
        setBusy(true)
        try {
            const data = await fetch(api, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ op: kind, skuId: item.skuId, ...(withQty ? { qty: n } : {}), ...(kind === 'deduct' && reason.trim() ? { reason: reason.trim() } : {}) }),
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
        ['庫存', s.available],
        ['露天已賣', s.sold],
        ['群內已賣', s.shop],
    ]
    // 送出後庫存會變成幾張（有張數的操作才顯示）
    const delta = !withQty || !valid || soldAtZero ? null : kind === 'sold' || kind === 'deduct' ? -n : n
    const after = delta === null ? null : Math.max(0, s.available + delta)

    return (
        <div className="fixed inset-0 z-30 bg-black/40 flex items-end sm:items-center justify-center p-4" role="dialog" aria-modal="true">
            <div className="bg-white rounded-2xl shadow-xl w-full max-w-sm p-5 space-y-3 max-h-[90vh] overflow-y-auto">
                <div>
                    <h2 className="font-bold text-slate-800">{itemLabel(item, itemMode)}</h2>
                    <p className="text-xs text-gray-500">{item.name}</p>
                    {s.exportedAt && (
                        <p className="text-[11px] text-sky-700">
                            {shortDate(s.exportedAt)} 導出・露天掛 {s.listed} {unit}
                        </p>
                    )}
                </div>
                <div className="grid grid-cols-3 gap-1 text-center text-[11px] bg-gray-50 rounded-lg p-2">
                    {nums.map(([label, v]) => (
                        <div key={label}>
                            <div className="text-gray-500">{label}</div>
                            <div className={`text-base font-bold ${label === '庫存' ? 'text-slate-900' : 'text-slate-600'}`}>{v}</div>
                        </div>
                    ))}
                </div>
                <div className="space-y-1">
                    {OPS.map((op) => {
                        const max = limitOf(op.kind, s)
                        // 露天賣出剩 0 時仍可以選：送出後伺服器會說明撞單怎麼處理（預購還沒公布配卡除外）
                        const off = max === 0 && (op.kind !== 'sold' || s.pending)
                        return (
                            <label
                                key={op.kind}
                                className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-sm ${kind === op.kind ? 'border-sky-500 bg-sky-50' : 'border-gray-200'} ${off ? 'opacity-50' : ''}`}
                            >
                                <input type="radio" name="inventory-op" checked={kind === op.kind} disabled={off} onChange={() => setKind(op.kind)} className="mt-1" />
                                <span className="flex-1">
                                    <span className="font-bold">{op.label}</span>
                                    {max > 0 && needsQty(op.kind) && op.kind !== 'restock' && <span className="text-xs text-gray-500">（最多 {max} {unit}）</span>}
                                    <span className="block text-[11px] text-gray-500">{op.hint(s, unit)}</span>
                                </span>
                            </label>
                        )
                    })}
                </div>
                {withQty && (
                    <div className="flex items-center justify-between gap-3">
                        <span className="text-sm text-gray-600">
                            {OPS.find((o) => o.kind === kind)?.label} 幾{unit}
                        </span>
                        <span className="inline-flex items-center border rounded-lg overflow-hidden">
                            <button type="button" className="w-10 h-10 text-lg text-gray-600" onClick={() => setQty(String(Math.max(1, (Number(qty) || 1) - 1)))} aria-label="減一">
                                −
                            </button>
                            <input
                                type="number"
                                inputMode="numeric"
                                min={1}
                                max={Math.max(1, limit)}
                                value={qty}
                                onChange={(e) => setQty(e.target.value)}
                                aria-label="張數"
                                className="w-16 h-10 text-center border-x text-base"
                            />
                            <button type="button" className="w-10 h-10 text-lg text-gray-600" onClick={() => setQty(String(Math.min(Math.max(1, limit), (Number(qty) || 0) + 1)))} aria-label="加一">
                                ＋
                            </button>
                        </span>
                    </div>
                )}
                {after !== null && (
                    <p className="text-sm text-slate-700 text-right">
                        庫存 {s.available} → <b className="tabular-nums">{after}</b> {unit}
                    </p>
                )}
                {kind === 'deduct' && after !== null && s.listed > after && (
                    <p className="text-xs text-sky-800 bg-sky-50 rounded-lg px-3 py-2">
                        露天掛 {s.listed} {unit}，扣完會比庫存多，記得去露天調整數量。
                    </p>
                )}
                {kind === 'deduct' && limit > 0 && (
                    <div className="space-y-1">
                        <div className="flex items-center gap-1.5 text-xs">
                            <span className="text-gray-600">原因（選填）</span>
                            {DEDUCT_REASONS.map((r) => (
                                <button
                                    key={r}
                                    type="button"
                                    onClick={() => setReason(r)}
                                    className={`px-2 py-1 rounded-full border ${reason === r ? 'border-sky-500 bg-sky-50 text-sky-800' : 'border-gray-300 text-gray-600'}`}
                                >
                                    {r}
                                </button>
                            ))}
                        </div>
                        <input
                            value={reason}
                            onChange={(e) => setReason(e.target.value)}
                            maxLength={50}
                            placeholder="例：卡角折到"
                            aria-label="扣減原因"
                            className="w-full text-sm border rounded-lg px-3 py-2 bg-gray-50"
                        />
                    </div>
                )}
                {soldAtZero ? (
                    <p className="text-xs text-amber-700">庫存 0 {unit}：可能和群內撞單，送出後會說明怎麼處理</p>
                ) : (
                    withQty &&
                    qty !== '' &&
                    !valid && <p className="text-xs text-amber-700">{limit === 0 ? '這個操作現在不能做' : `最多只能${kind === 'deduct' ? '扣' : '填'} ${limit} ${unit}`}</p>
                )}
                <div className="flex gap-2">
                    <button type="button" onClick={onClose} disabled={busy} className="flex-1 border border-slate-300 text-slate-700 py-2.5 rounded-lg font-bold text-sm">
                        取消
                    </button>
                    <button
                        type="button"
                        onClick={() => void submit()}
                        disabled={busy || !valid}
                        className="flex-1 bg-sky-600 text-white py-2.5 rounded-lg font-bold text-sm disabled:opacity-40"
                    >
                        {busy ? '處理中...' : '確定'}
                    </button>
                </div>
            </div>
        </div>
    )
}

// 庫存區塊：每個品項一列卡片（目前剩餘、露天掛、已賣），露天賣出 −1 一鍵完成
export function InventoryPanel({
    items,
    itemMode,
    readOnly,
    priceFinal = true,
    onOpen,
    api,
    onSaved,
}: {
    items: StockItem[]
    itemMode: boolean
    readOnly: boolean
    priceFinal?: boolean // 群友價已定版（或沒有預購）：沿用群友價的品項不用提醒「定版前可能變動」
    onOpen: (item: StockItem, op?: InventoryOp['kind']) => void
    api: string
    onSaved: () => Promise<void>
}) {
    const unit = itemMode ? '件' : '張'
    const [query, setQuery] = useState('')
    const [all, setAll] = useState(false)
    const [adjustOnly, setAdjustOnly] = useState(false)
    // 一鍵操作送出中的品項：按鈕停用，防手機連點
    const [sending, setSending] = useState<Set<number>>(new Set())
    const [toast, setToast] = useState('')
    const toastTimer = useRef<number | null>(null)
    const batch = useInventoryBatch({ api, items, unit, onSaved })
    const q = query.trim().toLowerCase()
    const matches = (i: StockItem) => !q || i.cardNumber.toLowerCase().includes(q) || i.name.toLowerCase().includes(q) || i.nameJp.toLowerCase().includes(q)
    const adjustCount = items.filter((i) => i.stock.needsAdjust).length
    const onlyAdjust = adjustOnly && adjustCount > 0 && !batch.mode
    // 批次清除只列導出過的；批次補貨、現貨價列全部；平常只列有庫存或導出過的（勾「列出全部」或搜尋才列全部）
    const shown = items.filter(
        (i) =>
            matches(i) &&
            (onlyAdjust
                ? i.stock.needsAdjust
                : batch.mode === 'unlist'
                  ? !!i.stock.exportedAt
                  : batch.mode === 'restock' || batch.mode === 'price' || all || q || hasStock(i.stock) || !!i.stock.exportedAt)
    )
    const anyExported = items.some((i) => i.stock.exportedAt)
    const anyShop = items.some((i) => i.stock.shop > 0)
    const allShownPicked = shown.length > 0 && shown.every((i) => batch.picked[i.skuId])
    const sum = (f: (s: StockView) => number) => items.reduce((n, i) => n + f(i.stock), 0)
    const anyPreorder = items.some((i) => i.stock.inPreorder)

    useEffect(() => () => {
        if (toastTimer.current) window.clearTimeout(toastTimer.current)
    }, [])
    const showToast = (text: string) => {
        setToast(text)
        if (toastTimer.current) window.clearTimeout(toastTimer.current)
        toastTimer.current = window.setTimeout(() => setToast(''), 2500)
    }

    // 一鍵操作：露天賣出 −1、已調整
    const quick = async (i: StockItem, op: 'sold' | 'adjusted') => {
        if (sending.has(i.skuId)) return
        setSending((s) => new Set(s).add(i.skuId))
        try {
            const data = await fetch(api, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ op, skuId: i.skuId, ...(op === 'sold' ? { qty: 1 } : {}) }),
            }).then((r) => r.json())
            if (!data.success) {
                await notify(`沒有存到：${data.error ?? '請重新整理'}`)
                return
            }
            const st = data.stock as StockView
            showToast(
                op === 'sold'
                    ? `${itemLabel(i, itemMode)} 露天賣出 1 ${unit}，庫存 ${st.available} ${unit}`
                    : `${itemLabel(i, itemMode)} 已調整：露天掛 ${st.listed} ${unit}`
            )
            await onSaved()
        } catch {
            await notify('網路中斷，不確定有沒有存到。請重新整理確認張數後再操作（不要連按）。')
        } finally {
            setSending((s) => {
                const next = new Set(s)
                next.delete(i.skuId)
                return next
            })
        }
    }

    return (
        <section className="bg-white rounded-xl shadow-sm border border-slate-200 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-bold text-sm text-slate-700">📦 庫存</h2>
                {!readOnly && !batch.mode && (
                    <div className="flex flex-wrap gap-2">
                        <button type="button" onClick={() => void batch.enter('restock')} className="border rounded-lg px-2.5 py-1.5 text-xs text-slate-700">
                            批次補貨
                        </button>
                        <button
                            type="button"
                            onClick={() => void batch.enter('unlist')}
                            disabled={!anyExported}
                            title={anyExported ? undefined : '這盒沒有導出過的品項'}
                            className="border rounded-lg px-2.5 py-1.5 text-xs text-slate-700 disabled:opacity-40"
                        >
                            批次清除導出標記
                        </button>
                        <button type="button" onClick={() => void batch.enter('price')} className="border rounded-lg px-2.5 py-1.5 text-xs text-slate-700">
                            設定現貨價
                        </button>
                    </div>
                )}
            </div>
            {batch.mode && (
                <p className="text-xs bg-sky-50 text-sky-900 rounded-lg px-3 py-2">
                    {batch.mode === 'unlist'
                        ? `批次清除導出標記：勾選露天賣場已下架（或下載後沒真的上傳）的品項。庫存不變，之後導出會預設勾選。`
                        : batch.mode === 'price'
                          ? `設定現貨價：群友在群內現貨買的價格。空白 = 沿用群友價（灰字）${itemMode ? '；周邊沒有群友價，要填了才賣' : ''}。改價只影響之後的下單，也會成為露天公式的基準價。`
                          : `批次補貨：在要補的品項填張數（1 ~ 999），最後按一次儲存。要扣減請用一般模式那一列的 ⋯。${anyPreorder ? '這盒再開盒要補給排隊群友，請用開盒配卡的「追加開盒」；這裡只補另外收的卡。' : ''}`}
                </p>
            )}
            <div className="flex flex-wrap gap-2 text-xs">
                {[
                    ['庫存', sum((s) => s.available)],
                    ['露天已賣', sum((s) => s.sold)],
                    ...(anyShop ? [['群內已賣', sum((s) => s.shop)] as const] : []),
                    ['露天掛', sum((s) => s.listed)],
                ].map(([label, v]) => (
                    <span key={label} className={`rounded-lg px-2.5 py-1 ${label === '庫存' ? 'bg-slate-800 text-white' : 'bg-gray-100'}`}>
                        {label} <b className={label === '庫存' ? 'text-base' : 'text-sm'}>{v}</b>
                    </span>
                ))}
            </div>
            {adjustCount > 0 && !batch.mode && (
                <div className="flex items-center justify-between gap-2 text-xs bg-amber-50 border border-amber-300 text-amber-900 rounded-lg px-3 py-2">
                    <span>⚠️ {adjustCount} 項露天要調整數量（群友買走後，露天掛的比庫存多）</span>
                    <button type="button" onClick={() => setAdjustOnly((v) => !v)} className="shrink-0 underline font-bold">
                        {adjustOnly ? '看全部' : '只看這些'}
                    </button>
                </div>
            )}
            <div className="flex items-center gap-2">
                <input
                    type="search"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder={itemMode ? '搜尋商品名稱' : '搜尋卡號後幾碼或卡名'}
                    aria-label="搜尋品項"
                    className="flex-1 min-w-0 border rounded-lg px-3 py-2 text-base sm:text-sm"
                />
                {batch.mode === 'unlist' ? (
                    <label className="flex items-center gap-1 text-xs text-gray-600 shrink-0">
                        <input type="checkbox" checked={allShownPicked} onChange={() => batch.toggleAll(shown)} disabled={shown.length === 0} />
                        {q ? `全選篩選結果（${shown.length} 項）` : `全選導出過的（${shown.length} 項）`}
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
                    {items.length === 0 ? '型錄裡還沒有品項。' : `目前沒有庫存。另外收到卡的話，勾「列出全部」或搜尋品項，按那一列的「＋補貨」。`}
                </p>
            ) : (
                <ul className="space-y-2">
                    {shown.map((i) => {
                        const s = i.stock
                        const add = batch.mode === 'restock' ? parseRestockDrafts({ [i.skuId]: batch.drafts[i.skuId] ?? '' }).total : 0
                        const busy = sending.has(i.skuId)
                        // 進了庫存不分來源（開盒剩卡、補貨），只列已賣
                        const details = [`露天已賣 ${s.sold}`, ...(anyShop ? [`群內已賣 ${s.shop}`] : [])]
                        return (
                            <li key={i.skuId} className={`rounded-lg border px-3 py-2 space-y-1.5 ${s.needsAdjust ? 'border-amber-300' : 'border-slate-200'}`}>
                                <div className="flex items-start gap-2">
                                    {batch.mode === 'unlist' && (
                                        <input
                                            type="checkbox"
                                            checked={!!batch.picked[i.skuId]}
                                            onChange={() => batch.toggle(i.skuId)}
                                            aria-label={`清除 ${itemLabel(i, itemMode)} 的導出標記`}
                                            className="mt-1 w-4 h-4"
                                        />
                                    )}
                                    <div className="flex-1 min-w-0">
                                        <span className="font-medium text-sm">{itemLabel(i, itemMode)}</span>
                                        <span className="block text-[11px] text-gray-400 truncate">{i.name}</span>
                                        {s.pending && <span className="inline-block mt-0.5 rounded-full bg-amber-100 text-amber-800 px-1.5 text-[10px]">預購還沒公布配卡</span>}
                                        {batch.mode !== 'price' && (
                                            <ShopPriceText
                                                item={i}
                                                priceFinal={priceFinal}
                                                onSetPrice={
                                                    readOnly
                                                        ? undefined
                                                        : () => {
                                                              setQuery(i.cardNumber)
                                                              void batch.enter('price')
                                                          }
                                                }
                                            />
                                        )}
                                    </div>
                                    <div className="text-right shrink-0">
                                        <div className="text-xs text-gray-500">
                                            庫存{' '}
                                            <b className={`text-lg tabular-nums ${s.available > 0 || add ? 'text-slate-900' : 'text-gray-400'}`}>
                                                {add ? `${s.available} → ${s.available + add}` : s.available}
                                            </b>{' '}
                                            {unit}
                                        </div>
                                        {s.exportedAt && (
                                            <div className="text-[11px] text-sky-700">
                                                露天掛 {s.listed}（{shortDate(s.exportedAt)} 導出）
                                            </div>
                                        )}
                                    </div>
                                </div>
                                <p className="text-[11px] text-gray-500">{details.join('・')}</p>
                                {s.pending && <p className="text-[11px] text-sky-800">ℹ 開盒剩卡公布配卡後才會加進庫存</p>}
                                {s.needsAdjust && !batch.mode && (
                                    <div className="flex items-center justify-between gap-2 text-[11px] bg-amber-50 text-amber-900 rounded-lg px-2 py-1.5">
                                        <span>
                                            ⚠️ 記得去露天調整數量（露天掛 {s.listed}、庫存 {s.available}）
                                        </span>
                                        {!readOnly && (
                                            <button
                                                type="button"
                                                onClick={() => void quick(i, 'adjusted')}
                                                disabled={busy}
                                                className="shrink-0 border border-amber-400 bg-white rounded-lg px-2 py-1 font-bold disabled:opacity-40"
                                            >
                                                已調整
                                            </button>
                                        )}
                                    </div>
                                )}
                                {batch.mode === 'price' ? (
                                    <div className="flex items-center justify-end gap-2 text-xs text-gray-500">
                                        現貨價
                                        <input
                                            type="text"
                                            inputMode="numeric"
                                            value={batch.drafts[i.skuId] ?? ''}
                                            onChange={(e) => batch.setDraft(i.skuId, e.target.value)}
                                            placeholder={i.groupPrice === null ? '未定' : String(i.groupPrice)}
                                            aria-label={`現貨價 ${itemLabel(i, itemMode)}`}
                                            className="w-24 border rounded-lg px-2 py-1.5 text-right text-base sm:text-xs placeholder:text-gray-300"
                                        />
                                    </div>
                                ) : batch.mode === 'restock' ? (
                                    <div className="flex items-center justify-end gap-2 text-xs text-gray-500">
                                        補
                                        <input
                                            type="text"
                                            inputMode="numeric"
                                            value={batch.drafts[i.skuId] ?? ''}
                                            onChange={(e) => batch.setDraft(i.skuId, e.target.value)}
                                            placeholder="+"
                                            aria-label={`補貨 ${itemLabel(i, itemMode)}`}
                                            className="w-20 border rounded-lg px-2 py-1.5 text-right text-base sm:text-xs"
                                        />
                                    </div>
                                ) : (
                                    !readOnly &&
                                    !batch.mode && (
                                        <div className="flex flex-wrap items-center gap-1.5">
                                            <button
                                                type="button"
                                                onClick={() => void quick(i, 'sold')}
                                                disabled={busy || s.pending}
                                                aria-label={`${itemLabel(i, itemMode)} 露天賣出 1 ${unit}`}
                                                className="rounded-lg bg-orange-600 text-white px-3 py-2 text-xs font-bold disabled:opacity-40"
                                            >
                                                {busy ? '處理中…' : '露天賣出 −1'}
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => onOpen(i, 'sold')}
                                                disabled={busy || s.pending}
                                                className="rounded-lg border px-3 py-2 text-xs text-slate-700 disabled:opacity-40"
                                            >
                                                賣出 N…
                                            </button>
                                            <button type="button" onClick={() => onOpen(i, 'restock')} disabled={busy} className="rounded-lg border px-3 py-2 text-xs text-slate-700 disabled:opacity-40">
                                                ＋補貨
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => onOpen(i)}
                                                disabled={busy}
                                                className="ml-auto rounded-lg border px-3 py-2 text-xs text-slate-700 disabled:opacity-40"
                                                aria-label={`${itemLabel(i, itemMode)} 的其他操作（扣減、更正露天賣出、清除導出標記）`}
                                            >
                                                ⋯
                                            </button>
                                        </div>
                                    )
                                )}
                            </li>
                        )
                    })}
                </ul>
            )}
            <p className="text-[10px] text-gray-400">
                庫存 ＝ {anyPreorder ? '開盒剩卡（公布配卡後自動進來）＋ ' : ''}補貨 − 扣減 − 已賣出（{unit}）。群內和露天共用這份庫存：露天掛著不扣，露天賣掉時記得按「露天賣出」。
            </p>
            {batch.mode && (
                <div className="sticky bottom-0 -mx-4 px-4 py-2.5 bg-white border-t border-slate-200 flex items-center justify-between gap-2">
                    <span className="text-xs text-gray-700">
                        {batch.mode === 'unlist'
                            ? `已勾 ${batch.pickedItems.length} 項（露天掛 ${batch.unlistTotal} ${unit}）`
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
                                (batch.mode === 'unlist'
                                    ? batch.pickedItems.length === 0
                                    : batch.mode === 'price'
                                      ? batch.prices.changed.length === 0 || batch.prices.invalid > 0
                                      : batch.restock.items.length === 0 || batch.restock.invalid > 0)
                            }
                            className="rounded-lg px-3 py-2 text-sm font-bold bg-slate-800 text-white disabled:opacity-40"
                        >
                            {batch.saving ? '儲存中…' : batch.mode === 'unlist' ? '清除' : '儲存'}
                        </button>
                    </div>
                </div>
            )}
            {toast && (
                <div role="status" className="fixed left-1/2 -translate-x-1/2 bottom-24 z-40 bg-slate-900/90 text-white text-sm rounded-full px-4 py-2 shadow-lg max-w-[90vw] text-center">
                    {toast}
                </div>
            )}
        </section>
    )
}

// 群內現貨價（品項名稱下的小字）：有現貨價用現貨價；沒有沿用群友價（定版前提醒還會變）；
// 都沒有：群內買不到，也沒有露天價的話導出會略過，給「設定現貨價」直接跳過去填
function ShopPriceText({ item, priceFinal, onSetPrice }: { item: StockItem; priceFinal: boolean; onSetPrice?: () => void }) {
    if (item.shopPrice != null) return <span className="block text-[10px] text-violet-700">現貨價 ${item.shopPrice}</span>
    if (item.groupPrice !== null)
        return (
            <span className="block text-[10px] text-gray-400">
                現貨價沿用群友價 ${item.groupPrice}
                {priceFinal ? '' : '（定版前可能變動）'}
            </span>
        )
    return (
        <span className="block text-[11px] text-amber-700">
            ⚠ 沒有現貨價：群內買不到{item.rutenPrice === null ? '、導出露天會略過' : ''}
            {onSetPrice && (
                <button type="button" onClick={onSetPrice} className="ml-1.5 underline font-bold">
                    設定現貨價
                </button>
            )}
        </span>
    )
}

// 導出前確認每項導出幾張（預設 = 目前剩餘）；導出只記導出張數，不扣目前剩餘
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
    const reExport = items.filter((i) => i.stock.exportedAt).length
    return (
        <div className="fixed inset-0 z-30 bg-black/40 flex items-end sm:items-center justify-center p-4" role="dialog" aria-modal="true">
            <div className="bg-white rounded-2xl shadow-xl w-full max-w-md p-5 space-y-3 max-h-[90vh] flex flex-col">
                <div>
                    <h2 className="font-bold text-slate-800">導出露天 {items.length} 項</h2>
                    <p className="text-xs text-gray-500">導出只記下導出張數（露天上掛幾{unit}），不扣庫存，群內照樣買得到。</p>
                </div>
                {reExport > 0 && (
                    <p className="text-xs bg-amber-50 text-amber-900 rounded-lg p-2">
                        ⚠️ 有 {reExport} 項之前導出過，再導出會在露天新增一個賣場；舊的賣場記得到露天刪掉，避免重複刊登。
                    </p>
                )}
                <div className="overflow-y-auto divide-y divide-gray-100 -mx-1 px-1">
                    {items.map((i) => (
                        <div key={i.skuId} className="flex items-center justify-between gap-2 py-2 text-sm">
                            <span className="min-w-0">
                                <span className="block truncate">{itemLabel(i, itemMode)}</span>
                                <span className="text-[11px] text-gray-500">
                                    庫存 {i.qty} {unit}
                                    {i.stock.exportedAt && `・${shortDate(i.stock.exportedAt)} 導出過`}
                                </span>
                            </span>
                            <input
                                type="number"
                                inputMode="numeric"
                                min={1}
                                max={i.qty}
                                value={qty[i.skuId]}
                                onChange={(e) => setQty((p) => ({ ...p, [i.skuId]: e.target.value }))}
                                aria-label={`${itemLabel(i, itemMode)} 導出${itemMode ? '數量' : '張數'}`}
                                className={`w-20 h-10 text-center border rounded-lg text-base ${!Number.isInteger(valueOf(i)) || valueOf(i) < 1 || valueOf(i) > i.qty ? 'border-amber-400 bg-amber-50' : ''}`}
                            />
                        </div>
                    ))}
                </div>
                <p className="text-[11px] text-gray-500 bg-gray-50 rounded-lg p-2">下載後沒有真的上傳到露天？之後在庫存區那一列按 ⋯「清除導出標記」。</p>
                {bad && <p className="text-xs text-amber-700">每項要填 1 到庫存之間的整數</p>}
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
