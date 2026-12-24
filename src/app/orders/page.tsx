'use client'

import { CodeTag } from '@/app/_components/code-tag'
import { useEffect, useState, type ReactNode } from 'react'
import Link from 'next/link'
import { loadMeResult, logout, type Me } from '@/lib/core/me'
import { isStaff, isStaffRole, ROLE_LABELS, type Role } from '@/lib/core/roles'
import { displayName } from '@/lib/box/display-name'
import { formatPrice } from '@/lib/order/bill'
import { canEditOrder, matchesTodo, needsCheckout, orderProgress, summarizeTodo, type MyOrderRow, type ProgressTone, type TodoKey } from '@/lib/order/my-todo'
import MemberNotice from '../member-notice'
import PlayerNav from '../_components/player-nav'
import { ClockIcon, ReceiptIcon, RefundIcon, WalletIcon } from '../_components/icons'
import { DarkModeToggle } from '../_components/player-theme'
import { useRefreshOnReturn } from '../_components/use-refresh-on-return'
import { msUntilNextPhaseChange } from '@/lib/box/box-status'
import type { MyBoxOrderRow } from '@/lib/box-preorder/player-view'
import BoxOrderCard from './box-order-card'

// 我的訂單（群友的「我的」頁）：
// - 身分列：暱稱、會員身分、登出
// - 要處理的事：待結帳（盒）、待補繳、待退款、退卡審核中（規則見 lib/order/my-todo）；點一格只列出那些卡盒，再點一次取消
// - 我的卡盒：依卡盒列出還沒結案的訂單（含預購與加購），點進去查看與修改；要結帳的直接標「去結帳」
// - 已結束的卡盒：盒子結束、帳都結清的，預設收合，點開才載入
// - 最下面：深色模式開關（只改這台裝置，見 lib/core/player-theme）
// - 底部導覽（player-nav）

async function loadOrders(): Promise<{ ok: boolean; orders: MyOrderRow[]; boxOrders: MyBoxOrderRow[] }> {
    try {
        const res = await fetch('/api/my/orders')
        if (!res.ok) return { ok: false, orders: [], boxOrders: [] }
        const data = await res.json()
        return data.success ? { ok: true, orders: data.orders, boxOrders: data.boxOrders ?? [] } : { ok: false, orders: [], boxOrders: [] }
    } catch (e) {
        console.error(e)
        return { ok: false, orders: [], boxOrders: [] }
    }
}

const TONE: Record<ProgressTone, string> = {
    action: 'bg-amber-100 text-amber-800',
    open: 'bg-emerald-50 text-emerald-700',
    done: 'bg-gray-100 text-gray-600',
    wait: 'bg-gray-100 text-gray-600',
}

// 已結束的卡盒（盒子結束、帳都結清）：預設收合，點開才載入（/api/my/orders?history=1），大廳與紅點不用撈這些
function HistorySection() {
    const [open, setOpen] = useState(false)
    const [rows, setRows] = useState<MyOrderRow[] | null>(null)
    const [boxRows, setBoxRows] = useState<MyBoxOrderRow[]>([])
    const [loading, setLoading] = useState(false)
    const [failed, setFailed] = useState(false)

    const load = async () => {
        setLoading(true)
        setFailed(false)
        try {
            const res = await fetch('/api/my/orders?history=1')
            const data = res.ok ? await res.json() : null
            if (!data?.success) throw new Error(data?.error)
            setRows(data.orders)
            setBoxRows(data.boxOrders ?? [])
        } catch (e) {
            console.error(e)
            setFailed(true)
        } finally {
            setLoading(false)
        }
    }
    const toggle = () => {
        const next = !open
        setOpen(next)
        if (next && rows === null && !loading) load()
    }

    return (
        <section className="space-y-2">
            <button
                type="button"
                onClick={toggle}
                aria-expanded={open}
                className="w-full flex items-center justify-between px-1 py-1 text-sm font-bold text-gray-600"
            >
                <span>已結束的卡盒{rows !== null && `（${rows.length + boxRows.length} 盒）`}</span>
                <span aria-hidden>{open ? '▲' : '▼'}</span>
            </button>
            {open &&
                (loading ? (
                    <p className="text-center text-xs text-gray-500 py-3">載入中...</p>
                ) : failed ? (
                    <div className="bg-white p-4 rounded-2xl shadow-sm text-center space-y-2">
                        <p className="text-sm text-amber-800 font-bold">載入失敗，請確認網路狀態</p>
                        <button type="button" onClick={load} className="bg-emerald-600 text-white px-4 py-1.5 rounded-lg text-sm font-bold">
                            重新載入
                        </button>
                    </div>
                ) : rows && rows.length + boxRows.length === 0 ? (
                    <p className="text-center text-xs text-gray-500 py-3">還沒有已結束的卡盒。</p>
                ) : (
                    <>
                        {rows?.map((o) => <OrderCard key={o.orderId ?? o.box.code} o={o} />)}
                        {boxRows.map((o) => (
                            <BoxOrderCard key={`box-${o.code}`} o={o} onChanged={() => void load()} />
                        ))}
                    </>
                ))}
        </section>
    )
}

// 我的卡盒的一盒（進行中與已結束的卡盒共用）
function OrderCard({ o }: { o: MyOrderRow }) {
    const progress = orderProgress(o)
    const checkout = needsCheckout(o)
    return (
        <Link
            href={`/orders/${encodeURIComponent(o.box.code)}`}
            className="block bg-white p-4 rounded-2xl shadow-sm border border-gray-200 space-y-2 hover:ring-2 hover:ring-emerald-200"
        >
            <div className="flex items-center justify-between gap-2">
                <span className={`${TONE[progress.tone]} text-[11px] font-bold px-2 py-0.5 rounded-md`}>{progress.text}</span>
                {!o.box.itemMode && <CodeTag code={o.box.code} className="text-gray-600" />}
            </div>
            <div className="flex items-end justify-between gap-3">
                <div className="min-w-0">
                    <h3 className="font-bold truncate">
                        {o.box.name}
                        {o.kind === 'SHOP' && <span className="ml-1.5 text-xs font-bold text-orange-700">現貨 #{o.round}</span>}
                    </h3>
                    <p className="text-xs text-gray-600 mt-0.5">
                        {o.orderedQty === 0 ? (
                            '卡已全部退回'
                        ) : (
                            <>
                                {o.kind === 'SHOP' ? `買 ${o.orderedQty} 張` : `訂 ${o.orderedQty} 張`}
                                {o.allocatedQty !== null && o.kind !== 'SHOP' && `・配到 ${o.allocatedQty} 張`}
                                ・{o.ticketNos.map((n) => `#${n}`).join('、')}
                            </>
                        )}
                    </p>
                </div>
                {o.total === 0 && o.unpricedQty > 0 ? (
                    <span className="text-sm font-bold text-gray-500 shrink-0">尚未定價</span>
                ) : (
                    <span className="text-lg font-black shrink-0">{formatPrice(o.total)}</span>
                )}
            </div>
            {(o.unpricedQty > 0 || o.pendingReturns > 0) && (
                <p className="text-[11px] text-amber-800">
                    {o.unpricedQty > 0 && `${o.unpricedQty} 張尚未定價（未計入金額）`}
                    {o.unpricedQty > 0 && o.pendingReturns > 0 && '・'}
                    {o.pendingReturns > 0 && `${o.pendingReturns} 張退卡審核中`}
                </p>
            )}
            <div className="flex items-center justify-between gap-2 border-t border-gray-100 pt-2">
                <span className="text-xs font-bold">
                    {o.openCharge > 0 && <span className="text-red-600">待補繳 {formatPrice(o.openCharge)}</span>}
                    {o.openCharge > 0 && o.openRefund > 0 && '・'}
                    {o.openRefund > 0 && <span className="text-emerald-700">待退款 {formatPrice(o.openRefund)}</span>}
                </span>
                {checkout ? (
                    <span className="shrink-0 text-sm font-bold text-white bg-emerald-700 px-3.5 py-1.5 rounded-lg">
                        {o.checkedOutAt ? '去補結帳' : '去結帳'}
                    </span>
                ) : (
                    <span className="shrink-0 text-sm font-bold text-emerald-700">
                        {canEditOrder(o) ? '查看與修改 →' : '查看 →'}
                    </span>
                )}
            </div>
        </Link>
    )
}

function TodoTile({
    icon,
    value,
    label,
    color,
    dot,
    selected,
    disabled,
    onClick,
}: {
    icon: ReactNode
    value: string
    label: string
    color: string
    dot?: boolean
    selected: boolean
    disabled: boolean
    onClick: () => void
}) {
    return (
        <button
            type="button"
            onClick={onClick}
            disabled={disabled}
            aria-pressed={selected}
            className={`relative flex flex-col items-center gap-1 py-2 px-0.5 rounded-xl min-h-11 disabled:opacity-40 ${
                selected ? 'bg-gray-100 ring-2 ring-gray-300' : 'hover:bg-gray-50'
            }`}
        >
            {dot && <span aria-hidden className="absolute top-1.5 right-3 w-2 h-2 rounded-full bg-red-600" />}
            <span className={color}>{icon}</span>
            <span className={`text-base font-black leading-tight ${disabled ? 'text-gray-500' : color}`}>{value}</span>
            <span className="text-[11px] text-gray-600">{label}</span>
        </button>
    )
}

export default function OrdersPage() {
    const [me, setMe] = useState<Me | null>(null)
    const [orders, setOrders] = useState<MyOrderRow[]>([])
    const [boxOrders, setBoxOrders] = useState<MyBoxOrderRow[]>([])
    const [loading, setLoading] = useState(true)
    const [loadError, setLoadError] = useState(false)
    const [reloadKey, setReloadKey] = useState(0)
    // 點「要處理的事」其中一格：只列出符合的卡盒
    const [filter, setFilter] = useState<TodoKey | null>(null)

    useEffect(() => {
        let ignore = false
        loadMeResult().then(async (res) => {
            if (ignore) return
            if (!res.ok) {
                setLoadError(true)
                setLoading(false)
                return
            }
            const user = res.user
            if (user?.status === 'APPROVED') {
                const list = await loadOrders()
                if (ignore) return
                if (!list.ok) {
                    setMe(user)
                    setLoadError(true)
                    setLoading(false)
                    return
                }
                setMe(user)
                setOrders(list.orders)
                setBoxOrders(list.boxOrders)
                setLoadError(false)
                setLoading(false)
            } else {
                setMe(user)
                setOrders([])
                setLoadError(false)
                setLoading(false)
            }
        })
        return () => {
            ignore = true
        }
    }, [reloadKey])

    // 切到背景一陣子再回來：重抓訂單（例如在 LINE 看到公布配卡）
    useRefreshOnReturn(() => setReloadKey((k) => k + 1))

    // 有卡盒到了截單、開放等時間點：自動重抓一次（例如截單後「截單前可修改」要換成等公布）
    useEffect(() => {
        const ms = msUntilNextPhaseChange(orders.map((o) => o.box))
        if (ms === null) return
        const timer = window.setTimeout(() => setReloadKey((k) => k + 1), ms + 500)
        return () => window.clearTimeout(timer)
    }, [orders])

    if (loading) return <div className="p-8 text-center text-gray-500">載入我的訂單中...</div>

    const cardTodo = summarizeTodo(orders)
    // 整盒預購要結帳的算進「待結帳」與紅點；待補繳、待退款也加進去
    const boxCheckout = boxOrders.filter((b) => b.needsCheckout).length
    const todo = {
        ...cardTodo,
        checkout: cardTodo.checkout + boxCheckout,
        charge: cardTodo.charge + boxOrders.reduce((s, b) => s + b.openCharge, 0),
        refund: cardTodo.refund + boxOrders.reduce((s, b) => s + b.openRefund, 0),
        actionBoxes: cardTodo.actionBoxes + boxCheckout,
    }
    const shownBox = filter === null ? boxOrders : boxOrders.filter((b) => (filter === 'checkout' ? b.needsCheckout : filter === 'charge' ? b.openCharge > 0 : filter === 'refund' ? b.openRefund > 0 : false))
    const shown = filter ? orders.filter((o) => matchesTodo(o, filter)) : orders
    const toggle = (key: TodoKey) => setFilter((f) => (f === key ? null : key))
    const approved = me?.status === 'APPROVED'
    const name = me ? displayName(me) : ''
    const FILTER_LABEL: Record<TodoKey, string> = { checkout: '待結帳', charge: '待補繳', refund: '待退款', returns: '退卡審核中' }

    return (
        <main className="min-h-screen bg-gray-100 pb-24 text-gray-800">
            <div className="max-w-md mx-auto p-4 space-y-4">
                <h1 className="sr-only">我的訂單</h1>
                {loadError ? (
                    <div className="bg-white p-6 rounded-2xl shadow-sm text-center space-y-3">
                        <p className="text-sm text-amber-800 font-bold">網路不穩，載入訂單失敗</p>
                        <p className="text-xs text-gray-500">請確認網路狀態後再試一次。</p>
                        <button
                            type="button"
                            onClick={() => {
                                setLoading(true)
                                setLoadError(false)
                                setReloadKey((k) => k + 1)
                            }}
                            className="bg-emerald-600 text-white px-4 py-2 rounded-lg text-sm font-bold"
                        >
                            重新載入
                        </button>
                    </div>
                ) : !approved ? (
                    <MemberNotice me={me} />
                ) : (
                    <>
                        {/* 身分列（登出移到底部設定區，避免在頂部誤觸） */}
                        <div className="flex items-center gap-3 px-0.5">
                            <div
                                aria-hidden
                                className="w-12 h-12 shrink-0 rounded-xl bg-emerald-700 text-white flex items-center justify-center text-xl font-black"
                            >
                                {[...name][0] ?? '?'}
                            </div>
                            <div className="flex-1 min-w-0">
                                <p className="font-bold text-lg truncate">{name}</p>
                                <p className="flex items-center gap-1.5 text-[11px] text-gray-600">
                                    <span className="bg-emerald-50 text-emerald-700 font-bold px-1.5 py-px rounded">
                                        {isStaffRole(me.role) ? ROLE_LABELS[me.role as Role] : '已核准會員'}
                                    </span>
                                    {me.lineDisplayName !== name && <span className="truncate">LINE：{me.lineDisplayName}</span>}
                                </p>
                            </div>
                        </div>

                        {/* 要處理的事：全為 0 時收成一行安心條，把我的卡盒推上第一屏 */}
                        {todo.checkout + todo.charge + todo.refund + todo.returns === 0 ? (
                            <div className="washi-safe border rounded-2xl px-4 py-3 text-sm font-bold flex items-center gap-2">
                                <span aria-hidden>✓</span>
                                <span>目前沒有待結帳或待處理款項</span>
                            </div>
                        ) : (
                            <section className="bg-white rounded-2xl shadow-sm border border-gray-200 p-3 pb-2">
                                <div className="flex items-baseline justify-between px-1 pb-2">
                                    <h2 className="font-bold text-sm">要處理的事</h2>
                                    <span className="text-[11px] text-gray-600">點一下只看那些卡盒</span>
                                </div>
                                <div className="grid grid-cols-4 gap-1">
                                    <TodoTile
                                        icon={<ReceiptIcon />}
                                        value={`${todo.checkout} 盒`}
                                        label="待結帳"
                                        color="text-amber-700"
                                        dot={todo.checkout > 0}
                                        selected={filter === 'checkout'}
                                        disabled={todo.checkout === 0}
                                        onClick={() => toggle('checkout')}
                                    />
                                    <TodoTile
                                        icon={<WalletIcon />}
                                        value={formatPrice(todo.charge)}
                                        label="待補繳"
                                        color="text-red-600"
                                        dot={todo.charge > 0}
                                        selected={filter === 'charge'}
                                        disabled={todo.charge === 0}
                                        onClick={() => toggle('charge')}
                                    />
                                    <TodoTile
                                        icon={<RefundIcon />}
                                        value={formatPrice(todo.refund)}
                                        label="待退款"
                                        color="text-emerald-700"
                                        selected={filter === 'refund'}
                                        disabled={todo.refund === 0}
                                        onClick={() => toggle('refund')}
                                    />
                                    <TodoTile
                                        icon={<ClockIcon />}
                                        value={`${todo.returns} 張`}
                                        label="退卡審核中"
                                        color="text-gray-700"
                                        selected={filter === 'returns'}
                                        disabled={todo.returns === 0}
                                        onClick={() => toggle('returns')}
                                    />
                                </div>
                            </section>
                        )}

                        {/* 我的卡盒 */}
                        <div className="flex items-center justify-between px-1">
                            <h2 className="font-bold text-sm">{filter ? `${FILTER_LABEL[filter]}的卡盒` : '我的卡盒'}</h2>
                            {filter ? (
                                <button onClick={() => setFilter(null)} className="text-xs text-emerald-700 font-bold py-1">
                                    顯示全部 {orders.length + boxOrders.length} 盒
                                </button>
                            ) : (
                                <span className="text-[11px] text-gray-600">{orders.length + boxOrders.length} 盒</span>
                            )}
                        </div>

                        {orders.length + boxOrders.length === 0 ? (
                            <div className="bg-white p-6 rounded-2xl shadow-sm text-center space-y-3">
                                <p className="text-sm text-gray-600">目前沒有進行中的訂單。</p>
                                <Link href="/" className="text-sm text-emerald-700 underline">
                                    到大廳選擇卡盒 →
                                </Link>
                            </div>
                        ) : (
                            <>
                                {shown.map((o) => (
                                    <OrderCard key={o.orderId ?? o.box.code} o={o} />
                                ))}
                                {shownBox.map((o) => (
                                    <BoxOrderCard key={`box-${o.code}`} o={o} onChanged={() => setReloadKey((k) => k + 1)} />
                                ))}
                            </>
                        )}
                        {!filter && <HistorySection />}
                    </>
                )}
                <div className="pt-2">
                    <DarkModeToggle onLogout={approved ? logout : undefined} />
                </div>
            </div>
            <PlayerNav active="orders" staff={isStaff(me)} badge={todo.actionBoxes} />
        </main>
    )
}
