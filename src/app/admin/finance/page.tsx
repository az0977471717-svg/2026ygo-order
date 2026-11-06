'use client'

import { useEffect, useState } from 'react'
import { formatPrice } from '@/lib/bill'
import AdminHeader from '../admin-header'

// 財務：各卡盒結帳金額、待結帳人數、退款 / 補收
// - 未結清：依玩家列出「我們欠玩家」（退款）與「玩家欠我們」（補收），處理完按「結清」
//   每位玩家預設收合成一行，展開後依卡盒分組；同一盒多筆且全是退款（或全是補收）時可以一次結清
// - 退款也可以由玩家在「我的訂單」按「已收到」自己結清
// - 新增調整：對某位玩家手動退款或補收（例如卡況折價、運費），在「未結清」標題旁的按鈕展開
// - 各卡盒：預設只列還有事要處理的（未公布配卡、有人待結帳、有未結清），其他收在「顯示全部」

type BoxSummary = {
    code: string
    name: string
    status: string
    allocatedAt: string | null
    pricesLockedAt: string | null
    checkedOutCount: number
    checkedOutTotal: number
    pendingCheckoutCount: number
    openRefund: number
    openCharge: number
    openCount: number
    net: number
}
type Adjustment = {
    id: number
    amount: number
    reason: string
    source: string
    status: string
    createdAt: string
    closedAt: string | null
    closeNote: string | null
    userId: string
    userName: string
    boxCode: string
    boxName: string
}

async function getJson(url: string) {
    try {
        const res = await fetch(url)
        const data = await res.json()
        return data.success ? data : null
    } catch (e) {
        console.error(e)
        return null
    }
}

export default function FinancePage() {
    const [boxes, setBoxes] = useState<BoxSummary[] | null>(null)
    const [open, setOpen] = useState<Adjustment[] | null>(null)
    const [closed, setClosed] = useState<Adjustment[] | null>(null)
    const [showClosed, setShowClosed] = useState(false)
    const [error, setError] = useState('')
    const [busy, setBusy] = useState(false)
    const [closeNotes, setCloseNotes] = useState<Record<number, string>>({})
    // 未結清：展開中的玩家；同一盒一次結清的備註（key：玩家|卡盒）
    const [expanded, setExpanded] = useState<Set<string>>(new Set())
    const [groupNotes, setGroupNotes] = useState<Record<string, string>>({})
    // 新增調整表單
    const [form, setForm] = useState({ boxCode: '', userId: '', direction: 'REFUND', amount: '', reason: '' })
    const [players, setPlayers] = useState<{ userId: string; name: string }[]>([])
    const [showForm, setShowForm] = useState(false)
    const [showAllBoxes, setShowAllBoxes] = useState(false)

    const load = async () => {
        const [f, a] = await Promise.all([getJson('/api/admin/finance'), getJson('/api/admin/adjustments?status=OPEN')])
        if (!f || !a) setError('載入失敗，請確認是管理員帳號並稍後再試')
        setBoxes(f?.boxes ?? [])
        setOpen(a?.adjustments ?? [])
        if (showClosed) setClosed((await getJson('/api/admin/adjustments?status=CLOSED'))?.adjustments ?? [])
    }

    useEffect(() => {
        let ignore = false
        Promise.all([getJson('/api/admin/finance'), getJson('/api/admin/adjustments?status=OPEN')]).then(([f, a]) => {
            if (ignore) return
            if (!f || !a) setError('載入失敗，請確認是管理員帳號並稍後再試')
            setBoxes(f?.boxes ?? [])
            setOpen(a?.adjustments ?? [])
        })
        return () => {
            ignore = true
        }
    }, [])

    const toggleClosed = async () => {
        const next = !showClosed
        setShowClosed(next)
        if (next && closed === null) setClosed((await getJson('/api/admin/adjustments?status=CLOSED'))?.adjustments ?? [])
    }

    // 選卡盒後載入這盒有訂單的玩家（新增調整用）
    const chooseBox = async (boxCode: string) => {
        setForm((f) => ({ ...f, boxCode, userId: '' }))
        setPlayers([])
        if (!boxCode) return
        const data = await getJson(`/api/admin/boxes/${encodeURIComponent(boxCode)}/player-bills`)
        setPlayers(data?.players ?? [])
    }

    const post = async (url: string, body: object, failLabel: string) => {
        setBusy(true)
        try {
            const res = await fetch(url, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(body),
            })
            const data = await res.json()
            if (!data.success) {
                alert(`${failLabel}: ${data.error}`)
                return false
            }
            await load()
            return true
        } catch (e) {
            console.error(e)
            alert(`${failLabel}，請確認網路狀態`)
            return false
        } finally {
            setBusy(false)
        }
    }

    const handleClose = async (a: Adjustment) => {
        const what = a.amount < 0 ? `已退款 ${formatPrice(-a.amount)} 給 ${a.userName}` : `已收到 ${a.userName} 補繳 ${formatPrice(a.amount)}`
        if (!confirm(`確定${what}？`)) return
        await post(`/api/admin/adjustments/${a.id}`, { note: closeNotes[a.id] ?? '' }, '結清失敗')
    }

    // 同一盒一次結清（只在全是退款或全是補收時出現）
    const handleCloseGroup = async (userName: string, boxCode: string, items: Adjustment[], key: string) => {
        const refund = items[0].amount < 0
        const total = items.reduce((sum, a) => sum + Math.abs(a.amount), 0)
        const what = refund ? `已退款給 ${userName}` : `已收到 ${userName} 補繳`
        if (!confirm(`確定 ${boxCode} 的 ${items.length} 筆全部${what}？合計 ${formatPrice(total)}`)) return
        const ok = await post('/api/admin/adjustments/close', { ids: items.map((a) => a.id), note: groupNotes[key] ?? '' }, '結清失敗')
        if (ok) setGroupNotes((prev) => ({ ...prev, [key]: '' }))
    }

    const toggleExpanded = (userId: string) =>
        setExpanded((prev) => {
            const next = new Set(prev)
            if (next.has(userId)) next.delete(userId)
            else next.add(userId)
            return next
        })

    const handleCreate = async () => {
        const ok = await post(
            '/api/admin/adjustments',
            { ...form, amount: Number(form.amount) },
            '新增失敗'
        )
        if (ok) {
            setForm((f) => ({ ...f, amount: '', reason: '' }))
            setShowForm(false)
        }
    }

    if (!boxes || !open) return <div className="p-8 text-center text-gray-500">載入財務資料中...</div>

    // 未結清依玩家分組，玩家底下再依卡盒分組
    type BoxGroup = { boxCode: string; boxName: string; items: Adjustment[]; refund: number; charge: number }
    const byPlayer = new Map<string, { name: string; count: number; refund: number; charge: number; boxes: Map<string, BoxGroup> }>()
    for (const a of open) {
        const p = byPlayer.get(a.userId) ?? { name: a.userName, count: 0, refund: 0, charge: 0, boxes: new Map<string, BoxGroup>() }
        const g = p.boxes.get(a.boxCode) ?? { boxCode: a.boxCode, boxName: a.boxName, items: [], refund: 0, charge: 0 }
        g.items.push(a)
        p.count += 1
        if (a.amount < 0) {
            p.refund += -a.amount
            g.refund += -a.amount
        } else {
            p.charge += a.amount
            g.charge += a.amount
        }
        p.boxes.set(a.boxCode, g)
        byPlayer.set(a.userId, p)
    }
    // 欠款 / 收款的金額說明，例如「欠他 $100・他欠 $50」
    const owe = (refund: number, charge: number) => (
        <>
            {refund > 0 && <span className="text-emerald-700 font-bold">欠他 {formatPrice(refund)}</span>}
            {refund > 0 && charge > 0 && '・'}
            {charge > 0 && <span className="text-red-600 font-bold">他欠 {formatPrice(charge)}</span>}
        </>
    )
    const totalRefund = open.filter((a) => a.amount < 0).reduce((s, a) => s - a.amount, 0)
    const totalCharge = open.filter((a) => a.amount > 0).reduce((s, a) => s + a.amount, 0)
    const field = 'w-full text-sm border rounded-lg px-2 py-1.5 bg-gray-50'
    const formValid =
        form.boxCode && form.userId && Number.isInteger(Number(form.amount)) && Number(form.amount) > 0 && form.reason.trim()
    // 還有事要處理的卡盒：還沒公布配卡、有人待結帳、有未結清的退款 / 補收
    const isActiveBox = (b: BoxSummary) => !b.allocatedAt || b.pendingCheckoutCount > 0 || b.openCount > 0
    const activeBoxes = boxes.filter(isActiveBox)
    const shownBoxes = showAllBoxes ? boxes : activeBoxes
    const hiddenBoxCount = boxes.length - activeBoxes.length

    return (
        <main className="min-h-screen bg-gray-100 pb-12 text-gray-800">
            <AdminHeader title="💵 財務" subtitle="結帳金額、退款與補收" backHref="/admin" />

            <div className="max-w-2xl mx-auto p-4 space-y-4">
                {error && <div className="bg-red-50 border border-red-200 text-red-700 text-sm p-3 rounded-lg">{error}</div>}

                {/* 未結清總覽 */}
                <div className="grid grid-cols-2 gap-3">
                    <div className="bg-white rounded-xl shadow-sm p-3 border border-emerald-200">
                        <div className="text-[11px] text-gray-500">待退給玩家（我們欠）</div>
                        <div className="text-xl font-black text-emerald-700">{formatPrice(totalRefund)}</div>
                    </div>
                    <div className="bg-white rounded-xl shadow-sm p-3 border border-red-200">
                        <div className="text-[11px] text-gray-500">待玩家補繳（玩家欠）</div>
                        <div className="text-xl font-black text-red-600">{formatPrice(totalCharge)}</div>
                    </div>
                </div>

                {/* 未結清：依玩家 */}
                <section className="bg-white rounded-xl shadow-sm border border-slate-200">
                    <div className="flex items-center justify-between gap-2 px-4 pt-4 pb-2">
                        <h2 className="font-bold text-sm text-slate-700">🧾 未結清（{open.length} 筆）</h2>
                        <button
                            onClick={() => setShowForm((v) => !v)}
                            className={`shrink-0 text-xs font-bold px-2.5 py-1 rounded-lg border ${
                                showForm ? 'bg-slate-100 border-slate-300 text-slate-600' : 'bg-white border-slate-800 text-slate-800'
                            }`}
                        >
                            {showForm ? '取消新增' : '＋ 新增退款 / 補收'}
                        </button>
                    </div>
                    {/* 新增退款 / 補收（按標題旁的按鈕展開） */}
                    {showForm && (
                        <div className="mx-4 mb-3 p-3 rounded-lg border border-slate-200 bg-slate-50 space-y-3">
                            <p className="text-[11px] text-gray-600 leading-relaxed">
                                針對<strong>個別玩家</strong>記一筆退款或補收，例如卡況折價、已付款的卡無法交付、運費、多收或少收。
                                「修正價格」的退款與剩卡補結帳由系統自動記錄，不用在這裡新增。原因會顯示在玩家的「我的訂單」。
                            </p>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs text-gray-600">
                                <label className="space-y-1">
                                    <span>卡盒</span>
                                    <select value={form.boxCode} onChange={(e) => chooseBox(e.target.value)} className={field}>
                                        <option value="">請選擇</option>
                                        {boxes.map((b) => (
                                            <option key={b.code} value={b.code}>
                                                {b.code} {b.name}
                                            </option>
                                        ))}
                                    </select>
                                </label>
                                <label className="space-y-1">
                                    <span>玩家</span>
                                    <select
                                        value={form.userId}
                                        onChange={(e) => setForm((f) => ({ ...f, userId: e.target.value }))}
                                        disabled={!form.boxCode}
                                        className={field}
                                    >
                                        <option value="">{form.boxCode ? '請選擇' : '先選卡盒'}</option>
                                        {players.map((p) => (
                                            <option key={p.userId} value={p.userId}>
                                                {p.name}
                                            </option>
                                        ))}
                                    </select>
                                </label>
                                <label className="space-y-1">
                                    <span>類型</span>
                                    <select
                                        value={form.direction}
                                        onChange={(e) => setForm((f) => ({ ...f, direction: e.target.value }))}
                                        className={field}
                                    >
                                        <option value="REFUND">退款給玩家（我們欠）</option>
                                        <option value="CHARGE">玩家補繳（玩家欠）</option>
                                    </select>
                                </label>
                                <label className="space-y-1">
                                    <span>金額（元）</span>
                                    <input
                                        type="number"
                                        inputMode="numeric"
                                        min={1}
                                        value={form.amount}
                                        onChange={(e) => setForm((f) => ({ ...f, amount: e.target.value }))}
                                        className={field}
                                    />
                                </label>
                            </div>
                            <label className="block space-y-1 text-xs text-gray-600">
                                <span>原因（會顯示給玩家）</span>
                                <input
                                    value={form.reason}
                                    onChange={(e) => setForm((f) => ({ ...f, reason: e.target.value }))}
                                    className={field}
                                />
                            </label>
                            <button
                                onClick={handleCreate}
                                disabled={busy || !formValid}
                                className="w-full bg-slate-800 text-white py-2 rounded-lg font-bold text-sm disabled:opacity-40"
                            >
                                新增
                            </button>
                        </div>
                    )}

                    {byPlayer.size === 0 ? (
                        <p className="text-xs text-gray-400 text-center py-6">目前沒有未結清的退款或補收。</p>
                    ) : (
                        <div className="divide-y">
                            {[...byPlayer.entries()].map(([userId, p]) => {
                                const isOpen = expanded.has(userId)
                                return (
                                    <div key={userId}>
                                        {/* 收合時一行：名字｜欠款｜筆數（卡盒） */}
                                        <button
                                            onClick={() => toggleExpanded(userId)}
                                            aria-expanded={isOpen}
                                            className="w-full px-4 py-3 flex items-center gap-2 text-left hover:bg-gray-50"
                                        >
                                            <span className="text-gray-400 text-xs w-3 shrink-0">{isOpen ? '▼' : '▶'}</span>
                                            <span className="font-bold truncate">{p.name}</span>
                                            <span className="text-xs shrink-0">{owe(p.refund, p.charge)}</span>
                                            <span className="ml-auto text-[11px] text-gray-400 truncate">
                                                {p.count} 筆（{[...p.boxes.keys()].join('、')}）
                                            </span>
                                        </button>
                                        {isOpen && (
                                            <div className="px-4 pb-3 space-y-3">
                                                {[...p.boxes.values()].map((g) => {
                                                    const key = `${userId}|${g.boxCode}`
                                                    const sameKind = g.refund === 0 || g.charge === 0
                                                    const canBatch = g.items.length > 1 && sameKind
                                                    const refund = g.refund > 0
                                                    return (
                                                        <div key={g.boxCode} className="space-y-1.5">
                                                            {/* 卡盒小標題與小計 */}
                                                            <div className="flex items-baseline justify-between gap-2 text-xs">
                                                                <span className="font-bold text-slate-700 truncate">
                                                                    {g.boxCode} <span className="font-normal text-gray-500">{g.boxName}</span>
                                                                </span>
                                                                <span className="shrink-0">{owe(g.refund, g.charge)}</span>
                                                            </div>
                                                            {g.items.map((a) => (
                                                                <div key={a.id} className="bg-gray-50 rounded-lg p-2 text-xs space-y-1.5">
                                                                    <div className="flex items-start gap-2">
                                                                        <span
                                                                            className={`shrink-0 px-1.5 rounded font-bold ${
                                                                                a.amount < 0 ? 'bg-emerald-100 text-emerald-800' : 'bg-red-100 text-red-700'
                                                                            }`}
                                                                        >
                                                                            {a.amount < 0 ? '退款' : '補收'}
                                                                        </span>
                                                                        <span className="flex-1 min-w-0 text-gray-600">
                                                                            {a.reason}
                                                                            <span className="text-gray-400">・{new Date(a.createdAt).toLocaleDateString()}</span>
                                                                        </span>
                                                                        <span className="shrink-0 font-bold">{formatPrice(Math.abs(a.amount))}</span>
                                                                    </div>
                                                                    <div className="flex items-center gap-2">
                                                                        <input
                                                                            value={closeNotes[a.id] ?? ''}
                                                                            onChange={(e) => setCloseNotes((prev) => ({ ...prev, [a.id]: e.target.value }))}
                                                                            placeholder="備註（選填，例：轉帳末五碼）"
                                                                            aria-label="結清備註"
                                                                            className="flex-1 min-w-0 border rounded px-2 py-1 bg-white"
                                                                        />
                                                                        <button
                                                                            onClick={() => handleClose(a)}
                                                                            disabled={busy}
                                                                            className="shrink-0 bg-slate-800 text-white px-3 py-1 rounded font-bold disabled:opacity-40"
                                                                        >
                                                                            {a.amount < 0 ? '已退款' : '已收到'}
                                                                        </button>
                                                                    </div>
                                                                </div>
                                                            ))}
                                                            {/* 同一盒多筆、全是退款或全是補收：一次結清 */}
                                                            {canBatch && (
                                                                <div className="flex items-center gap-2 text-xs border border-dashed border-slate-300 rounded-lg p-2">
                                                                    <input
                                                                        value={groupNotes[key] ?? ''}
                                                                        onChange={(e) => setGroupNotes((prev) => ({ ...prev, [key]: e.target.value }))}
                                                                        placeholder="一次結清的備註（選填）"
                                                                        aria-label={`${g.boxCode} 一次結清備註`}
                                                                        className="flex-1 min-w-0 border rounded px-2 py-1 bg-white"
                                                                    />
                                                                    <button
                                                                        onClick={() => handleCloseGroup(p.name, g.boxCode, g.items, key)}
                                                                        disabled={busy}
                                                                        className="shrink-0 bg-white border border-slate-800 text-slate-800 px-3 py-1 rounded font-bold disabled:opacity-40"
                                                                    >
                                                                        這盒全部{refund ? '已退款' : '已收到'}（{g.items.length} 筆）
                                                                    </button>
                                                                </div>
                                                            )}
                                                        </div>
                                                    )
                                                })}
                                            </div>
                                        )}
                                    </div>
                                )
                            })}
                        </div>
                    )}
                </section>

                {/* 各卡盒 */}
                <section className="bg-white rounded-xl shadow-sm border border-slate-200">
                    <h2 className="font-bold text-sm text-slate-700 px-4 pt-4 pb-2">
                        📦 各卡盒
                        {!showAllBoxes && boxes.length > 0 && <span className="ml-1 font-normal text-[11px] text-gray-400">（只列還有事要處理的）</span>}
                    </h2>
                    {boxes.length === 0 ? (
                        <p className="text-xs text-gray-400 text-center py-6">還沒有任何訂單。</p>
                    ) : (
                        <div className="divide-y text-xs">
                            {shownBoxes.length === 0 && (
                                <p className="px-4 py-3 text-gray-400">所有卡盒都已結帳、結清。</p>
                            )}
                            {shownBoxes.map((b) => (
                                <div key={b.code} className="px-4 py-3 space-y-1">
                                    <div className="flex items-baseline justify-between gap-2">
                                        <span className="font-bold text-sm truncate">
                                            {b.code} {b.name}
                                        </span>
                                        <span className="shrink-0 text-sm font-black text-slate-800">淨額 {formatPrice(b.net)}</span>
                                    </div>
                                    <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-gray-500">
                                        <span>
                                            已結帳 {b.checkedOutCount} 人・{formatPrice(b.checkedOutTotal)}
                                        </span>
                                        {b.allocatedAt ? (
                                            <span className={b.pendingCheckoutCount > 0 ? 'text-amber-700' : ''}>
                                                待結帳 {b.pendingCheckoutCount} 人{!b.pricesLockedAt && '（尚未定版）'}
                                            </span>
                                        ) : (
                                            <span>尚未公布配卡</span>
                                        )}
                                        {b.openRefund > 0 && <span className="text-emerald-700">待退款 {formatPrice(b.openRefund)}</span>}
                                        {b.openCharge > 0 && <span className="text-red-600">待補收 {formatPrice(b.openCharge)}</span>}
                                    </div>
                                </div>
                            ))}
                        </div>
                    )}
                    {hiddenBoxCount > 0 && (
                        <button
                            onClick={() => setShowAllBoxes((v) => !v)}
                            className="w-full border-t px-4 py-2 text-xs text-gray-500 hover:bg-gray-50"
                        >
                            {showAllBoxes ? '只顯示還有事要處理的 ▲' : `顯示全部卡盒（另有 ${hiddenBoxCount} 盒已結帳、結清）▼`}
                        </button>
                    )}
                    <p className="px-4 pb-3 pt-2 text-[10px] text-gray-400">
                        淨額 = 已結帳金額 + 所有退款與補收（含未結清）；全部結清後就是這盒實際收到的金額。
                    </p>
                </section>

                {/* 已結清紀錄 */}
                <section className="bg-white rounded-xl shadow-sm border border-slate-200">
                    <button onClick={toggleClosed} className="w-full flex justify-between px-4 py-3 text-sm text-gray-500">
                        <span>✅ 已結清紀錄</span>
                        <span>{showClosed ? '收合 ▲' : '展開 ▼'}</span>
                    </button>
                    {showClosed && (
                        <div className="divide-y border-t text-xs">
                            {closed === null ? (
                                <p className="px-4 py-2 text-gray-400">載入中...</p>
                            ) : closed.length === 0 ? (
                                <p className="px-4 py-2 text-gray-400">沒有紀錄。</p>
                            ) : (
                                closed.map((a) => (
                                    <div key={a.id} className="px-4 py-2 flex items-start gap-2 text-gray-500">
                                        <span className="shrink-0">{a.amount < 0 ? '退款' : '補收'}</span>
                                        <span className="flex-1 min-w-0">
                                            {a.userName}・{a.boxCode}・{a.reason}
                                            <span className="block text-[10px]">
                                                {a.closedAt && new Date(a.closedAt).toLocaleString()}・{a.closeNote}
                                            </span>
                                        </span>
                                        <span className="shrink-0">{formatPrice(Math.abs(a.amount))}</span>
                                    </div>
                                ))
                            )}
                        </div>
                    )}
                </section>
            </div>
        </main>
    )
}
