'use client'

import { useEffect, useRef, useState } from 'react'
import { useParams } from 'next/navigation'
import AdminHeader, { adminHome } from '@/app/admin/_components/admin-header'
import { ask, notify } from '@/app/_components/dialog'
import { SHOP_STATE_LABELS, type ShopState } from '@/lib/shop/shop-rules'
import ProxyOrder from './proxy-order'

// 後台群內現貨訂單：每位群友每張現貨訂單一張卡片（同一人結帳後再買是第 2 張）
// - 代加現貨（規則同群友自己買）
// - 交卡：分好卡交給群友後標記；已交卡的訂單之後再買會開新的一張
// - 收款：群友自己結帳後確認收款；沒上系統的現場付款用「代結帳並收款」
// - 代為退卡：只退還沒結帳的卡（群友自己不能退群內現貨），卡回到還能賣、不遞補

type Line = { skuId: number; cardNumber: string; name: string; nameJp: string; rarity: string; price: number; ticketIds: number[] }
type ShopOrder = {
    id: number
    userId: string
    name: string
    disabled: boolean
    round: number
    placedAt: string
    checkedOutAt: string | null
    checkoutTotal: number | null
    paidConfirmedAt: string | null
    deliveredAt: string | null
    qty: number
    total: number
    items: Line[]
}
type Data = { state: ShopState; orders: ShopOrder[] } | { error: string }
type Filter = 'active' | 'unpaid' | 'undelivered' | 'all'

const money = (n: number) => `$${n.toLocaleString('zh-TW')}`
const fmt = (s: string) => new Date(s).toLocaleString('zh-TW', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })
const done = (o: ShopOrder) => !!o.checkedOutAt && !!o.paidConfirmedAt && !!o.deliveredAt

async function load(code: string): Promise<Data> {
    try {
        const d = await (await fetch(`/api/admin/boxes/${encodeURIComponent(code)}/shop-orders`)).json()
        return d.success ? { state: d.state, orders: d.orders } : { error: d.error || '載入失敗' }
    } catch (e) {
        console.error(e)
        return { error: '載入失敗，請確認網路狀態' }
    }
}

export default function AdminShopOrders() {
    const { code } = useParams<{ code: string }>()
    const [data, setData] = useState<Data | null>(null)
    const [filter, setFilter] = useState<Filter>('active')
    const [keyword, setKeyword] = useState('')
    const [busy, setBusy] = useState(false)
    const busyRef = useRef(false)
    const [preset, setPreset] = useState<{ id: string; name: string; seq: number } | null>(null)
    // 代為退卡：選了哪一行，填原因後送出
    const [returning, setReturning] = useState<{ order: ShopOrder; line: Line; qty: number } | null>(null)
    const [reason, setReason] = useState('')
    const api = `/api/admin/boxes/${encodeURIComponent(code)}/shop-orders`

    useEffect(() => {
        let alive = true
        load(code).then((d) => {
            if (alive) setData(d)
        })
        return () => {
            alive = false
        }
    }, [code])
    const reload = async () => setData(await load(code))

    const post = async (body: object, title: string) => {
        if (busyRef.current) return false
        busyRef.current = true
        setBusy(true)
        try {
            const d = await (await fetch(api, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).json()
            void notify(d.success ? d.message : d.error, { title: d.success ? title : '操作失敗' })
            await reload()
            return !!d.success
        } catch (e) {
            console.error(e)
            void notify('沒收到伺服器回應，請重新整理確認結果', { title: '操作失敗' })
            return false
        } finally {
            busyRef.current = false
            setBusy(false)
        }
    }

    if (!data) return <div className="p-8 text-center text-gray-500">載入群內現貨訂單中...</div>
    if ('error' in data) {
        return (
            <main className="min-h-screen bg-gray-100 text-gray-800">
                <AdminHeader title="🛍️ 群內現貨訂單" backHref={adminHome(code)} />
                <p className="p-8 text-center text-gray-500">{data.error}</p>
            </main>
        )
    }

    const kw = keyword.trim().toLowerCase()
    const shown = data.orders
        .filter((o) =>
            filter === 'all' ? true : filter === 'unpaid' ? !o.paidConfirmedAt : filter === 'undelivered' ? !o.deliveredAt : !done(o)
        )
        .filter((o) => !kw || o.name.toLowerCase().includes(kw) || o.items.some((i) => i.cardNumber.toLowerCase().includes(kw) || i.name.toLowerCase().includes(kw)))
    const toConfirm = data.orders.filter((o) => o.checkedOutAt && !o.paidConfirmedAt)
    const totalQty = data.orders.reduce((s, o) => s + o.qty, 0)

    const confirmAll = async () => {
        const sum = toConfirm.reduce((s, o) => s + (o.checkoutTotal ?? 0), 0)
        const ok = await ask(`確認收到 ${toConfirm.length} 張已結帳現貨訂單的款項，共 ${money(sum)}？`, { title: '確認收款', confirmText: '確認收款' })
        if (ok) await post({ action: 'confirm', orderIds: toConfirm.map((o) => o.id) }, '確認收款')
    }
    const confirmOne = async (o: ShopOrder) => {
        const ok = await ask(`確認收到「${o.name}」現貨第 ${o.round} 張訂單 ${money(o.checkoutTotal ?? 0)}？`, { title: '確認收款', confirmText: '確認收款' })
        if (ok) await post({ action: 'confirm', orderIds: [o.id] }, '確認收款')
    }
    const checkout = async (o: ShopOrder) => {
        const ok = await ask(`替「${o.name}」結帳現貨第 ${o.round} 張訂單：${o.qty} 張、${money(o.total)}，並確認已收款？\n\n用在群友沒上系統、現場付款。`, {
            title: '代結帳並收款',
            confirmText: '結帳並收款',
        })
        if (ok) await post({ action: 'checkout', orderId: o.id, expectedTotal: o.total }, '代結帳並收款')
    }
    const cancelPay = async (o: ShopOrder) => {
        const ok = await ask(`取消「${o.name}」現貨第 ${o.round} 張訂單的收款？會回到「待店長確認」。`, { title: '取消收款', confirmText: '取消收款', danger: true })
        if (ok) await post({ action: 'cancelPay', orderId: o.id }, '取消收款')
    }
    const deliver = async (o: ShopOrder, delivered: boolean) => {
        if (!delivered) {
            const ok = await ask(`取消「${o.name}」現貨第 ${o.round} 張訂單的交卡標記？`, { title: '取消交卡', confirmText: '取消交卡', danger: true })
            if (!ok) return
        }
        await post({ action: 'deliver', orderId: o.id, delivered }, delivered ? '已交卡' : '取消交卡')
    }
    const submitReturn = async () => {
        if (!returning) return
        const { order, line, qty } = returning
        const r = reason.trim()
        if (!r) return void notify('請填寫原因（例如：12/23 LINE 告知，已同意）', { title: '代為退卡' })
        const ok = await ask(`替「${order.name}」退掉 ${line.cardNumber} ${line.name}（${line.rarity}）${qty} 張？\n\n卡回到庫存（目前剩餘），不遞補。`, {
            title: '代為退卡',
            confirmText: '退卡',
            danger: true,
        })
        if (!ok) return
        // 同一行的卡價格相同，退最後買的
        const ids = [...line.ticketIds].sort((a, b) => b - a).slice(0, qty)
        if (await post({ action: 'return', ticketIds: ids, reason: r }, '代為退卡')) {
            setReturning(null)
            setReason('')
        }
    }

    return (
        <main className="min-h-screen bg-gray-100 pb-12 text-gray-800">
            <AdminHeader title="🛍️ 群內現貨訂單" subtitle={`${data.orders.length} 張訂單・${totalQty} 張卡・${SHOP_STATE_LABELS[data.state]}`} backHref={adminHome(code)} />
            <div className="max-w-2xl mx-auto p-4 space-y-3">
                {(data.state === 'OPEN' || data.state === 'STOPPED') && (
                    <ProxyOrder code={code} stopped={data.state === 'STOPPED'} preset={preset} onDone={reload} />
                )}

                {toConfirm.length > 0 && (
                    <div className="flex items-center justify-between gap-2 bg-sky-50 border border-sky-200 rounded-xl px-4 py-2.5 text-sm">
                        <span>
                            {toConfirm.length} 張已結帳、待確認收款
                        </span>
                        <button type="button" onClick={() => void confirmAll()} disabled={busy} className="rounded-lg px-3 py-1.5 text-xs font-bold bg-sky-600 text-white">
                            全部確認收款
                        </button>
                    </div>
                )}

                <div className="flex flex-wrap items-center gap-2">
                    <input
                        value={keyword}
                        onChange={(e) => setKeyword(e.target.value)}
                        placeholder="搜尋群友、卡號 / 卡名"
                        aria-label="搜尋群友、卡號或卡名"
                        className="flex-1 min-w-40 text-sm border rounded-lg px-3 py-1.5 bg-white"
                    />
                    <select value={filter} onChange={(e) => setFilter(e.target.value as Filter)} aria-label="篩選" className="text-sm border rounded-lg px-2 py-1.5 bg-white">
                        <option value="active">還沒完成</option>
                        <option value="unpaid">還沒收款</option>
                        <option value="undelivered">還沒交卡</option>
                        <option value="all">全部</option>
                    </select>
                </div>

                {shown.length === 0 && <p className="text-xs text-gray-400 text-center py-6">{data.orders.length === 0 ? '還沒有人買群內現貨。' : '沒有符合的訂單'}</p>}

                {shown.map((o) => (
                    <section key={o.id} className="bg-white rounded-xl shadow-sm border border-slate-200">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 px-4 py-2.5 border-b">
                            <span className="font-bold min-w-0 truncate">{o.name}</span>
                            {o.disabled && <span className="text-[11px] font-bold bg-red-100 text-red-700 px-1.5 py-0.5 rounded">已停用</span>}
                            <span className="text-xs text-gray-500">
                                現貨 #{o.round}・{fmt(o.placedAt)}
                            </span>
                            <span className="ml-auto flex flex-wrap gap-1 text-[11px] font-bold">
                                {!o.checkedOutAt ? (
                                    <span className="bg-amber-100 text-amber-800 px-1.5 py-0.5 rounded">待結帳</span>
                                ) : o.paidConfirmedAt ? (
                                    <span className="bg-emerald-100 text-emerald-800 px-1.5 py-0.5 rounded">已收款</span>
                                ) : (
                                    <span className="bg-sky-100 text-sky-800 px-1.5 py-0.5 rounded">已結帳・待確認</span>
                                )}
                                {o.deliveredAt && <span className="bg-slate-200 text-slate-700 px-1.5 py-0.5 rounded">已交卡</span>}
                            </span>
                        </div>
                        <ul className="divide-y divide-gray-100 text-sm">
                            {o.items.map((i) => (
                                <li key={`${i.skuId}:${i.price}`} className="px-4 py-1.5">
                                    <div className="flex items-center justify-between gap-2">
                                        <span className="min-w-0 truncate">
                                            <span className="text-[11px] font-mono text-gray-400 mr-1.5">{i.cardNumber}</span>
                                            <span className="text-[11px] font-bold bg-slate-100 px-1.5 rounded mr-1.5">{i.rarity}</span>
                                            {i.name}
                                        </span>
                                        <span className="shrink-0 flex items-center gap-2">
                                            <span className="text-xs text-gray-500">
                                                {money(i.price)} × {i.ticketIds.length}
                                            </span>
                                            {!o.checkedOutAt && (
                                                <button
                                                    type="button"
                                                    onClick={() => {
                                                        setReturning({ order: o, line: i, qty: 1 })
                                                        setReason('')
                                                    }}
                                                    disabled={busy}
                                                    aria-label={`代為退卡 ${o.name} ${i.cardNumber} ${i.rarity}`}
                                                    className="text-[11px] border border-gray-300 text-gray-600 rounded px-1.5 py-0.5"
                                                >
                                                    退
                                                </button>
                                            )}
                                        </span>
                                    </div>
                                    {returning?.order.id === o.id && returning.line === i && (
                                        <div className="mt-1.5 flex flex-wrap items-center gap-2 bg-red-50 rounded-lg px-2 py-1.5">
                                            <label className="text-xs text-gray-700">
                                                退
                                                <select
                                                    value={returning.qty}
                                                    onChange={(e) => setReturning({ ...returning, qty: Number(e.target.value) })}
                                                    className="mx-1 border rounded px-1 py-0.5 bg-white"
                                                >
                                                    {i.ticketIds.map((_, n) => (
                                                        <option key={n} value={n + 1}>
                                                            {n + 1}
                                                        </option>
                                                    ))}
                                                </select>
                                                張
                                            </label>
                                            <input
                                                value={reason}
                                                onChange={(e) => setReason(e.target.value)}
                                                maxLength={200}
                                                placeholder="原因（例如：12/23 LINE 告知，已同意）"
                                                aria-label="代為退卡原因"
                                                className="flex-1 min-w-40 text-base sm:text-xs border rounded px-2 py-1 bg-white"
                                            />
                                            <button type="button" onClick={() => void submitReturn()} disabled={busy} className="text-xs font-bold bg-red-600 text-white rounded px-2 py-1">
                                                代為退卡
                                            </button>
                                            <button type="button" onClick={() => setReturning(null)} className="text-xs text-gray-600 border rounded px-2 py-1 bg-white">
                                                取消
                                            </button>
                                        </div>
                                    )}
                                </li>
                            ))}
                        </ul>
                        <div className="flex flex-wrap items-center gap-2 px-4 py-2.5 border-t bg-slate-50 rounded-b-xl">
                            <span className="text-sm">
                                {o.qty} 張・<strong>{money(o.checkedOutAt ? (o.checkoutTotal ?? 0) : o.total)}</strong>
                            </span>
                            <span className="ml-auto flex flex-wrap gap-1.5">
                                {!o.checkedOutAt && !o.disabled && (data.state === 'OPEN' || data.state === 'STOPPED') && (
                                    <button
                                        type="button"
                                        onClick={() => setPreset({ id: o.userId, name: o.name, seq: Date.now() })}
                                        className="text-xs border border-slate-300 text-slate-700 rounded-lg px-2 py-1"
                                    >
                                        ＋ 代加
                                    </button>
                                )}
                                {!o.checkedOutAt && !o.disabled && (
                                    <button type="button" onClick={() => void checkout(o)} disabled={busy} className="text-xs border border-sky-300 text-sky-800 rounded-lg px-2 py-1">
                                        代結帳並收款
                                    </button>
                                )}
                                {o.checkedOutAt && !o.paidConfirmedAt && (
                                    <button type="button" onClick={() => void confirmOne(o)} disabled={busy} className="text-xs font-bold bg-sky-600 text-white rounded-lg px-2 py-1">
                                        確認收款
                                    </button>
                                )}
                                {o.paidConfirmedAt && (
                                    <button type="button" onClick={() => void cancelPay(o)} disabled={busy} className="text-xs border text-gray-500 rounded-lg px-2 py-1">
                                        取消收款
                                    </button>
                                )}
                                {o.deliveredAt ? (
                                    <button type="button" onClick={() => void deliver(o, false)} disabled={busy} className="text-xs border text-gray-500 rounded-lg px-2 py-1">
                                        取消交卡
                                    </button>
                                ) : (
                                    <button type="button" onClick={() => void deliver(o, true)} disabled={busy} className="text-xs font-bold bg-slate-800 text-white rounded-lg px-2 py-1">
                                        已交卡
                                    </button>
                                )}
                            </span>
                        </div>
                    </section>
                ))}
            </div>
        </main>
    )
}
