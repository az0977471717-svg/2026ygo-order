'use client'

import { useEffect, useRef, useState } from 'react'
import { useParams } from 'next/navigation'
import AdminHeader, { adminHome } from '@/app/admin/_components/admin-header'
import BoxCoverEditor from '@/app/admin/_components/box-cover-editor'
import { ask, notify } from '@/app/_components/dialog'
import { BOX_PHASE_LABELS, MAX_REASON, groupUnitPrice, tierLadder, unallocatedAfter } from '@/lib/box-preorder/box-preorder-rules'
import type { AdminBoxOrder, AdminBoxView } from '@/lib/box-preorder/admin-view'
import SettingsForm from './settings-form'

// 後台整盒預購管理頁：開團設定、喊單狀況、截單叫貨、公布到貨（砍單時依號碼牌配盒）、每張訂單的退盒／結帳／收款／交盒
// 隱私：🔒 成本價、專屬價、覆寫只有管理員看得到；助手看到有專屬設定的訂單只顯示「由管理員收款」

type Data = AdminBoxView | { error: string }

const money = (n: number) => `$${n.toLocaleString('zh-TW')}`
const fmt = (s: string | null) => (s ? new Date(s).toLocaleString('zh-TW', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }) : '—')
// 代為退盒的上限：已結帳的只能退配到的盒子（沒配到的不在帳上）
const returnMax = (o: AdminBoxOrder) => (o.checkedOutAt ? o.allocated : o.qty)
const termText = (t: { discountType: string; discountVal: number | null }) =>
    t.discountType === 'COST' ? '成本價' : t.discountType === 'MINUS' ? `每盒折 ${money(t.discountVal ?? 0)}` : `少 ${t.discountVal ?? 0}%`

async function load(code: string): Promise<Data> {
    try {
        const d = await (await fetch(`/api/admin/boxes/${encodeURIComponent(code)}/box-preorder`)).json()
        return d.success ? (d as AdminBoxView) : { error: d.error || '載入失敗' }
    } catch (e) {
        console.error(e)
        return { error: '載入失敗，請確認網路狀態' }
    }
}

export default function AdminBoxPreorder() {
    const { code } = useParams<{ code: string }>()
    const [data, setData] = useState<Data | null>(null)
    const [busy, setBusy] = useState(false)
    const busyRef = useRef(false)
    const [editing, setEditing] = useState(false)
    const [arrived, setArrived] = useState('')
    const [finalPrice, setFinalPrice] = useState('')
    const [returning, setReturning] = useState<{ order: AdminBoxOrder; count: number } | null>(null)
    const [reason, setReason] = useState('')
    const [overriding, setOverriding] = useState<{ order: AdminBoxOrder; price: string } | null>(null)
    const enc = encodeURIComponent(code)
    const api = `/api/admin/boxes/${enc}/box-preorder`

    useEffect(() => {
        let alive = true
        load(code).then((d) => {
            if (alive) setData(d)
        })
        return () => {
            alive = false
        }
    }, [code])

    const send = async (url: string, method: string, body: object, title: string) => {
        if (busyRef.current) return false
        busyRef.current = true
        setBusy(true)
        try {
            const d = await (await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).json()
            void notify(d.success ? d.message : d.error, { title: d.success ? title : '操作失敗' })
            if (d.success) setData(d as AdminBoxView)
            else setData(await load(code))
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
    const patch = (body: object, title: string) => send(api, 'PATCH', body, title)
    const orderAction = (body: object, title: string) => send(`${api}/orders`, 'POST', body, title)

    const header = <AdminHeader title="📦 整盒預購" subtitle={data && !('error' in data) ? data.box.name : code} backHref={adminHome(code)} backLabel="總覽" />
    if (!data) return <div className="p-8 text-center text-gray-500">載入整盒預購中...</div>
    if ('error' in data) {
        return (
            <main className="min-h-screen bg-gray-100 text-gray-800">
                {header}
                <p className="p-8 text-center text-gray-500">{data.error}</p>
            </main>
        )
    }

    const sale = data.sale
    if (!sale) {
        return (
            <main className="min-h-screen bg-gray-100 text-gray-800">
                {header}
                <div className="max-w-2xl mx-auto p-4 space-y-3">
                    {data.canStart && data.isAdmin ? (
                        <>
                            <p className="text-xs text-gray-600">群友喊整盒、拿號碼牌；全團盒數越多每盒越便宜。叫貨後群友不能自己退；到貨後依號碼牌配盒（砍單時前面的先配）。不需要卡表。</p>
                            <SettingsForm initial={null} isNew hasCostMembers={!!data.hasCostMembers} busy={busy} onSubmit={(body, publish) => void send(api, 'POST', { ...body, publish }, '開整盒預購')} />
                        </>
                    ) : (
                        <p className="p-8 text-center text-gray-500">{data.box.mode !== 'CATALOG' ? '周邊不能開整盒預購' : '這盒還沒開整盒預購（只有管理員能開）'}</p>
                    )}
                </div>
            </main>
        )
    }

    const phase = sale.phase
    const canEdit = data.isAdmin && (phase === 'DRAFT' || phase === 'SCHEDULED' || phase === 'OPEN')
    const ladder = tierLadder(sale.basePrice, sale.tiers)
    const arrivedNum = arrived.trim() === '' ? sale.total : Number(arrived)
    const suggested = groupUnitPrice(arrivedNum, sale.basePrice, sale.tiers)
    const missing = phase === 'ORDERED' ? unallocatedAfter(data.tickets.map((t) => ({ ...t, userId: t.name })), arrivedNum) : []

    const publish = async () => {
        const price = finalPrice.trim() === '' ? suggested : Number(finalPrice)
        const text =
            missing.length > 0
                ? `實到 ${arrivedNum} 盒，依號碼牌配盒；${missing.length} 盒這次沒到貨。\n最終每盒團購價 ${money(price)}。\n\n公布後群友就能結帳，價格不能再改。`
                : `全數到貨（${arrivedNum} 盒），最終每盒團購價 ${money(price)}。\n\n公布後群友就能結帳，價格不能再改。`
        if (
            await ask(text, {
                title: '公布到貨並開放結帳',
                confirmText: '公布並開放結帳',
                cancelText: '先再檢查',
            })
        )
            await patch({ action: 'arrive', arrived: arrivedNum, finalPrice: price }, '公布到貨')
    }
    const submitReturn = async () => {
        if (!returning) return
        const ok = await orderAction({ action: 'return', orderId: returning.order.orderId, count: returning.count, reason: reason.trim() }, '代為退盒')
        if (ok) {
            setReturning(null)
            setReason('')
        }
    }
    const submitOverride = async () => {
        if (!overriding) return
        const ok = await orderAction({ action: 'override', orderId: overriding.order.orderId, price: overriding.price.trim() === '' ? null : Number(overriding.price) }, '整盒單價')
        if (ok) setOverriding(null)
    }

    const totalAllocated = data.orders.reduce((s, o) => s + o.allocated, 0)
    const checkedOut = data.orders.filter((o) => o.checkedOutAt).length

    return (
        <main className="min-h-screen bg-gray-100 text-gray-800 pb-16">
            {header}
            <div className="max-w-2xl mx-auto p-4 space-y-4">
                {/* 概況 */}
                <section className="bg-white rounded-xl p-4 shadow-sm space-y-2 text-sm">
                    <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs font-bold px-1.5 py-0.5 rounded bg-amber-100 text-amber-800">{BOX_PHASE_LABELS[phase]}</span>
                        <span className="font-bold">
                            全團 {sale.total} 盒・{sale.finalPrice !== null ? '最終' : '目前'}每盒 {money(sale.groupPrice)}
                        </span>
                    </div>
                    {sale.next && (
                        <p className="text-xs text-gray-600">
                            再 {sale.next.need} 盒降到 {money(sale.next.unitPrice)}
                        </p>
                    )}
                    <ul className="text-xs text-gray-600 flex flex-wrap gap-x-3 gap-y-1">
                        {ladder.map((t) => (
                            <li key={t.minBoxes} className={t.unitPrice === sale.groupPrice ? 'font-bold text-gray-900' : ''}>
                                {t.minBoxes} 盒起 {money(t.unitPrice)}
                            </li>
                        ))}
                    </ul>
                    <p className="text-xs text-gray-500">
                        開放 {fmt(sale.openAt)}・叫貨 {fmt(sale.closeAt)}
                        {sale.maxPerUser !== null && `・每人最多 ${sale.maxPerUser} 盒`}
                        {sale.arrivedQty !== null && `・實到 ${sale.arrivedQty} 盒（配出 ${totalAllocated} 盒）`}
                    </p>
                    {data.isAdmin && <p className="text-xs text-gray-500">🔒 成本價 {sale.costPrice != null ? money(sale.costPrice) : '沒填'}（只有管理員看得到）</p>}
                    {data.isAdmin && (
                        <BoxCoverEditor
                            code={data.box.code}
                            coverImageUrl={data.box.coverImageUrl}
                            onSaved={(next) => setData((prev) => (prev && !('error' in prev) ? { ...prev, box: { ...prev.box, coverImageUrl: next } } : prev))}
                        />
                    )}
                </section>

                {/* 設定 */}
                {canEdit &&
                    (editing ? (
                        <SettingsForm
                            initial={{ basePrice: sale.basePrice, tiers: sale.tiers, openAt: sale.openAt, closeAt: sale.closeAt, maxPerUser: sale.maxPerUser, costPrice: sale.costPrice ?? null }}
                            isNew={false}
                            hasCostMembers={!!data.hasCostMembers}
                            busy={busy}
                            onCancel={() => setEditing(false)}
                            onSubmit={async (body) => {
                                if (await patch({ action: 'update', ...body }, '修改整盒預購')) setEditing(false)
                            }}
                        />
                    ) : (
                        <button onClick={() => setEditing(true)} className="w-full text-sm font-bold border rounded-xl py-2.5 bg-white hover:bg-slate-50">
                            ✏️ 修改價格與時間
                        </button>
                    ))}

                {/* 流程按鈕 */}
                {data.isAdmin && phase === 'DRAFT' && (
                    <button
                        disabled={busy}
                        onClick={async () => {
                            if (
                                await ask('確定開放這盒整盒預購給群友喊單？\n到開放時間後群友就能在大廳看到並喊盒。', {
                                    title: '開放整盒喊單',
                                    confirmText: '開放給群友',
                                    cancelText: '先不開放',
                                })
                            )
                                await patch({ action: 'open' }, '開放喊單')
                        }}
                        className="w-full bg-sky-600 hover:bg-sky-700 text-white rounded-xl py-3 font-bold text-sm disabled:opacity-40"
                    >
                        🚀 開放給群友喊單
                    </button>
                )}
                {data.isAdmin && (phase === 'OPEN' || phase === 'SCHEDULED' || (phase === 'ORDERED' && sale.status === 'OPEN')) && (
                    <button
                        disabled={busy}
                        onClick={async () => {
                            if (
                                await ask(`截單叫貨：全團 ${sale.total} 盒。\n截單後群友不能再修改或取消喊單，後續僅能由店長代為退盒。`, {
                                    title: '截單叫貨',
                                    confirmText: '截單叫貨',
                                    cancelText: '先不截單',
                                    danger: true,
                                })
                            )
                                await patch({ action: 'close' }, '截單叫貨')
                        }}
                        className="w-full border border-amber-500 bg-white hover:bg-amber-50 text-amber-800 rounded-xl py-3 font-bold text-sm disabled:opacity-40"
                    >
                        🔒 截單叫貨（鎖定群友喊單）
                    </button>
                )}
                {data.isAdmin && phase === 'ORDERED' && (
                    <section className="bg-white rounded-xl p-4 shadow-sm space-y-3 text-sm">
                        <h2 className="font-bold">到貨了？</h2>
                        <div className="grid grid-cols-2 gap-3 text-xs text-gray-600">
                            <label className="space-y-1">
                                <span className="font-bold text-gray-800">實到盒數</span>
                                <input inputMode="numeric" value={arrived} onChange={(e) => setArrived(e.target.value.replace(/\D/g, ''))} placeholder={String(sale.total)} className="w-full text-sm border rounded-lg px-2 py-2 bg-gray-50" />
                            </label>
                            <label className="space-y-1">
                                <span className="font-bold text-gray-800">最終每盒團購價</span>
                                <input inputMode="numeric" value={finalPrice} onChange={(e) => setFinalPrice(e.target.value.replace(/\D/g, ''))} placeholder={String(suggested)} className="w-full text-sm border rounded-lg px-2 py-2 bg-gray-50" />
                            </label>
                        </div>
                        <p className="text-xs text-gray-600">
                            建議 {money(suggested)}（實到 {arrivedNum} 盒套階梯）
                            {missing.length > 0 ? `；依號碼牌配盒，${missing.length} 盒沒配到：${missing.slice(0, 8).map((t) => `#${t.ticketNo} ${t.name}`).join('、')}${missing.length > 8 ? '…' : ''}` : '；全部都配得到'}
                        </p>
                        <button disabled={busy} onClick={() => void publish()} className="w-full bg-emerald-600 text-white rounded-xl py-3 font-bold text-sm disabled:opacity-40">
                            {arrived.trim() === '' || arrivedNum >= sale.total ? '全數到貨並公布' : '公布並定版'}
                        </button>
                    </section>
                )}

                {/* 訂單 */}
                <section className="space-y-2">
                    <h2 className="text-xs font-bold text-slate-500">
                        {data.orders.length} 位群友{sale.allocatedAt && `・已結帳 ${checkedOut} 位`}
                    </h2>
                    {data.orders.length === 0 && <p className="bg-white rounded-xl p-4 text-sm text-gray-500 text-center">還沒有人喊盒</p>}
                    {data.orders.map((o) => (
                        <div key={o.orderId} className="bg-white rounded-xl p-3 shadow-sm space-y-2 text-sm">
                            <div className="flex flex-wrap items-center gap-2">
                                <span className="font-bold">{o.name}</span>
                                {o.disabled && <span className="text-[11px] font-bold px-1.5 py-0.5 rounded bg-red-100 text-red-700">已停用</span>}
                                <span className="text-xs text-gray-600">
                                    {sale.allocatedAt ? `配到 ${o.allocated} / ${o.qty} 盒` : `${o.qty} 盒`}・號碼牌 {o.ticketNos.map((n) => `#${n}`).join(' ')}
                                </span>
                            </div>
                            <div className="flex flex-wrap items-center gap-2 text-xs">
                                {o.unitPrice !== null ? (
                                    <span>
                                        每盒 {money(o.unitPrice)}
                                        {o.total !== null && `・${o.checkedOutAt ? '結帳' : '預估'} ${money(o.total)}`}
                                    </span>
                                ) : (
                                    <span className="text-gray-500">🔒 由管理員收款</span>
                                )}
                                {data.isAdmin && o.term && <span className="px-1.5 py-0.5 rounded bg-slate-100">🔒 {termText(o.term)}</span>}
                                {data.isAdmin && o.override != null && <span className="px-1.5 py-0.5 rounded bg-slate-100">🔒 覆寫 {money(o.override)}</span>}
                                {o.checkedOutAt && <span className="px-1.5 py-0.5 rounded bg-sky-100 text-sky-800">已結帳</span>}
                                {o.paidConfirmedAt && <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800">已收款</span>}
                                {o.deliveredAt && <span className="px-1.5 py-0.5 rounded bg-violet-100 text-violet-800">已交盒</span>}
                            </div>
                            {/* 訂單動作主次分層：右側推進（代結帳／確認收款／標記已交盒），左側隔離逆向與進階操作（退盒／改單價／取消） */}
                            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
                                <div className="flex flex-wrap items-center gap-2">
                                    {phase !== 'ARCHIVED' && returnMax(o) > 0 && (data.isAdmin || !o.adminOnly) && (
                                        <button
                                            type="button"
                                            onClick={() => setReturning({ order: o, count: 1 })}
                                            className="text-xs font-bold text-red-700 underline underline-offset-2 px-1 py-1"
                                        >
                                            代為退盒
                                        </button>
                                    )}
                                    {data.isAdmin && !o.checkedOutAt && phase !== 'ARCHIVED' && (
                                        <button
                                            type="button"
                                            onClick={() => setOverriding({ order: o, price: o.override != null ? String(o.override) : '' })}
                                            className="text-xs border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 rounded-lg px-2 py-1"
                                        >
                                            🔒 改單價
                                        </button>
                                    )}
                                    {data.isAdmin && o.paidConfirmedAt && (
                                        <button
                                            type="button"
                                            onClick={async () => {
                                                if (
                                                    await ask(`取消「${o.name}」的收款確認？`, {
                                                        title: '取消收款確認',
                                                        confirmText: '取消收款',
                                                        cancelText: '維持已收款',
                                                        danger: true,
                                                    })
                                                )
                                                    await orderAction({ action: 'cancelPaid', orderId: o.orderId }, '取消收款')
                                            }}
                                            className="text-xs text-slate-500 underline underline-offset-2 px-1 py-1"
                                        >
                                            取消收款
                                        </button>
                                    )}
                                    {sale.allocatedAt && o.allocated > 0 && o.deliveredAt && (
                                        <button
                                            type="button"
                                            onClick={() => void orderAction({ action: 'undeliver', orderId: o.orderId }, '取消交盒')}
                                            className="text-xs text-slate-500 underline underline-offset-2 px-1 py-1"
                                        >
                                            取消交盒
                                        </button>
                                    )}
                                </div>
                                <div className="flex flex-wrap items-center justify-end gap-1.5">
                                    {sale.allocatedAt && o.allocated > 0 && !o.deliveredAt && (
                                        <button
                                            type="button"
                                            onClick={() => void orderAction({ action: 'deliver', orderId: o.orderId }, '標記已交盒')}
                                            className={`text-xs rounded-lg px-2.5 py-1.5 font-bold ${
                                                o.paidConfirmedAt
                                                    ? 'border border-violet-600 bg-violet-50 hover:bg-violet-100 text-violet-800'
                                                    : 'border border-slate-300 bg-white hover:bg-slate-50 text-slate-700'
                                            }`}
                                        >
                                            📦 標記已交盒
                                        </button>
                                    )}
                                    {sale.allocatedAt && !o.checkedOutAt && o.allocated > 0 && o.total !== null && !o.disabled && (
                                        <button
                                            type="button"
                                            onClick={async () => {
                                                if (
                                                    await ask(`替「${o.name}」結帳：${o.allocated} 盒、${money(o.total!)}？`, {
                                                        title: '代群友結帳',
                                                        confirmText: '確定代結帳',
                                                        cancelText: '先不結帳',
                                                    })
                                                )
                                                    await orderAction({ action: 'checkout', orderId: o.orderId, expectedTotal: o.total }, '代結帳')
                                            }}
                                            className="text-xs bg-slate-800 hover:bg-slate-900 text-white rounded-lg px-3 py-1.5 font-bold"
                                        >
                                            代結帳
                                        </button>
                                    )}
                                    {o.checkedOutAt && !o.paidConfirmedAt && o.total !== null && (
                                        <button
                                            type="button"
                                            onClick={async () => {
                                                if (
                                                    await ask(`確認收到「${o.name}」${money(o.total!)}？\n確認後會標記為已收款（記帳用途，可隨時取消收款）。`, {
                                                        title: '確認收款',
                                                        confirmText: '確認已收款',
                                                        cancelText: '還沒收到',
                                                    })
                                                )
                                                    await orderAction({ action: 'confirmPaid', orderId: o.orderId }, '確認收款')
                                            }}
                                            className="text-xs bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg px-3 py-1.5 font-bold"
                                        >
                                            ✓ 確認收款
                                        </button>
                                    )}
                                </div>
                            </div>
                            {returning?.order.orderId === o.orderId && (
                                <div className="border-t pt-2 space-y-2 text-xs">
                                    <div className="flex items-center gap-2">
                                        <span>退</span>
                                        <input
                                            inputMode="numeric"
                                            value={returning.count}
                                            onChange={(e) => setReturning({ ...returning, count: Math.min(returnMax(o), Number(e.target.value.replace(/\D/g, '')) || 0) })}
                                            className="w-16 border rounded-lg px-2 py-1.5 bg-gray-50"
                                        />
                                        <span>{o.checkedOutAt ? `盒（最多 ${returnMax(o)} 盒，只退配到的）` : '盒（先退沒配到的）'}</span>
                                    </div>
                                    <input value={reason} maxLength={MAX_REASON} onChange={(e) => setReason(e.target.value)} placeholder="原因（必填）" className="w-full border rounded-lg px-2 py-1.5 bg-gray-50" />
                                    {o.checkedOutAt && <p className="text-amber-700">已結帳：退掉配到的盒子會自動開退款。</p>}
                                    <div className="flex gap-2">
                                        <button onClick={() => setReturning(null)} className="flex-1 border rounded-lg py-2 font-bold">
                                            取消
                                        </button>
                                        <button disabled={busy || returning.count < 1 || !reason.trim()} onClick={() => void submitReturn()} className="flex-1 bg-red-600 text-white rounded-lg py-2 font-bold disabled:opacity-40">
                                            代為退盒
                                        </button>
                                    </div>
                                </div>
                            )}
                            {overriding?.order.orderId === o.orderId && (
                                <div className="border-t pt-2 space-y-2 text-xs">
                                    <p className="text-gray-600">🔒 這張單的每盒單價（優先於團購價與會員專屬價；空白 = 取消覆寫）</p>
                                    <input inputMode="numeric" value={overriding.price} onChange={(e) => setOverriding({ ...overriding, price: e.target.value.replace(/\D/g, '') })} className="w-full border rounded-lg px-2 py-1.5 bg-gray-50" />
                                    <div className="flex gap-2">
                                        <button onClick={() => setOverriding(null)} className="flex-1 border rounded-lg py-2 font-bold">
                                            取消
                                        </button>
                                        <button disabled={busy} onClick={() => void submitOverride()} className="flex-1 bg-slate-800 text-white rounded-lg py-2 font-bold disabled:opacity-40">
                                            儲存
                                        </button>
                                    </div>
                                </div>
                            )}
                        </div>
                    ))}
                </section>

                {data.isAdmin && phase === 'PUBLISHED' && (
                    <button
                        disabled={busy}
                        onClick={async () => {
                            if (
                                await ask('結束這次整盒預購？結束後不能再退盒或結帳，且這盒無法重開整盒預購（紀錄會保留）。', {
                                    title: '結束整盒預購',
                                    confirmText: '確定結束整盒預購',
                                    cancelText: '先不結束',
                                    danger: true,
                                })
                            )
                                await patch({ action: 'archive' }, '結束整盒預購')
                        }}
                        className="w-full border border-red-300 bg-white hover:bg-red-50 text-red-700 rounded-xl py-2.5 font-bold text-sm disabled:opacity-40"
                    >
                        結束整盒預購（不可重開）
                    </button>
                )}
            </div>
        </main>
    )
}
