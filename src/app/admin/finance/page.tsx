'use client'

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { formatPrice } from '@/lib/order/bill'
import { daysSince, STALE_DAYS } from '@/lib/order/overdue-rules'
import AdminHeader from '@/app/admin/_components/admin-header'
import { notifyAdminNavChanged } from '@/app/admin/_components/admin-nav'
import { ask, notify } from '@/app/_components/dialog'
import ClosedRecords from './closed-records'
import StaleSection, { type DisabledUnpaidRow, type UnconfirmedRow } from './stale-section'
import { countPeople, type UnpaidRow } from '@/lib/order/unpaid-reminder'

// 財務（記帳本：系統只知道群友有沒有按「結帳」，實際收付款在系統外處理）
// - 最上面四格（2×2）：待確認收款（即時，點了到「待收・催繳」）、待結帳（已定版的卡盒，點了到「各卡盒」）、待退給群友、待群友補繳（點了到「退款・補收」）
// - 分頁依「要做的事」分開（各自標數量）；預設開有事的那一頁，網址 #stale / #open 直接開待收・催繳 / 退款・補收
// - 分頁「待收・催繳」：群友已結帳尚未確認收款（不限天數，滿 7 天標 ⏰）、定版超過 7 天還沒結帳的群友、停用會員未結帳（stale-section）
// - 分頁「退款・補收」：還沒交付的退款 / 補收（資料庫狀態 OPEN），錢交付後按「已退款 / 已收到」結清
//   依群友列出「我們欠群友」（退款）與「群友欠我們」（補收）；開立超過 7 天的標天數
//   每位群友預設收合成一行，展開後依卡盒分組；同一盒多筆且全是退款（或全是補收）時可以一次結清
//   退款也可以由群友在「我的訂單」按「已收到」自己結清
//   新增調整：對某位群友手動退款或補收（例如卡況折價、運費），在標題旁的按鈕展開
// - 分頁「各卡盒」：預設只列還有事要處理的（未公布配卡、有人待結帳、待確認收款、有未結清），其他收在「顯示全部」
// - 分頁「已結清」：已結清紀錄（closed-records）

type Tab = 'remind' | 'adjust' | 'boxes' | 'closed'

type BoxSummary = {
    code: string
    name: string
    kind: 'PREORDER' | 'SHOP' | 'BOX_PREORDER' // 群內現貨另外一列，以訂單計；整盒預購只有管理員看得到
    status: string
    allocatedAt: string | null
    pricesLockedAt: string | null
    checkedOutCount: number
    checkedOutTotal: number
    unconfirmedCount: number
    unconfirmedTotal: number
    pendingCheckoutCount: number
    pendingCheckoutTotal: number // 待結帳金額（目前定價；未定版是預估）
    pendingUnpricedQty: number // 待結帳但還沒定價的張數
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
    // 定版超過 7 天還沒結帳（催結帳分頁）；載入失敗當作沒有，不擋其他分頁
    const [unpaid, setUnpaid] = useState<UnpaidRow[] | null>(null)
    // 停用會員配到、還沒結帳的卡（催結帳不算他們，另外列出）
    const [disabledUnpaid, setDisabledUnpaid] = useState<DisabledUnpaidRow[]>([])
    // 群友已結帳、尚未確認收款（即時，不限 7 天；待收・催繳分頁最上方）
    const [unconfirmed, setUnconfirmed] = useState<UnconfirmedRow[]>([])
    // 未結清有變動（結清、新增）時遞增，讓已結清紀錄重新載入
    const [refreshKey, setRefreshKey] = useState(0)
    const [error, setError] = useState('')
    const [busy, setBusy] = useState(false)
    const [closeNotes, setCloseNotes] = useState<Record<number, string>>({})
    // 未結清：展開中的玩家；同一盒一次結清的備註（key：玩家|卡盒）
    const [expanded, setExpanded] = useState<Set<string>>(new Set())
    const [groupNotes, setGroupNotes] = useState<Record<string, string>>({})
    // 新增調整表單
    // saleKind：掛在單卡預購或整盒預購的訂單（整盒預購只有管理員的財務頁有）
    const [form, setForm] = useState({ boxCode: '', saleKind: 'PREORDER', userId: '', direction: 'REFUND', amount: '', reason: '' })
    const [players, setPlayers] = useState<{ userId: string; name: string }[]>([])
    const [showForm, setShowForm] = useState(false)
    const [showAllBoxes, setShowAllBoxes] = useState(false)
    // 各卡盒搜尋（代號／名稱）：有輸入時搜全部卡盒，不只還有事要處理的
    const [boxQuery, setBoxQuery] = useState('')
    // null = 還沒選：資料載入後依網址 # 或「哪一頁有事」決定（見下方 currentTab）
    const [tab, setTab] = useState<Tab | null>(null)

    const load = async () => {
        const [f, a, o] = await Promise.all([
            getJson('/api/admin/finance'),
            getJson('/api/admin/adjustments?status=OPEN'),
            getJson('/api/admin/overdue'),
        ])
        if (!f || !a) setError('載入失敗，請確認網路狀態後再試一次')
        setBoxes(f?.boxes ?? [])
        setOpen(a?.adjustments ?? [])
        if (o) {
            setUnpaid(o.unpaid ?? [])
            setDisabledUnpaid(o.disabledUnpaid ?? [])
            setUnconfirmed(o.unconfirmed ?? [])
        }
        setRefreshKey((k) => k + 1)
        notifyAdminNavChanged()
    }

    useEffect(() => {
        let ignore = false
        Promise.all([
            getJson('/api/admin/finance'),
            getJson('/api/admin/adjustments?status=OPEN'),
            getJson('/api/admin/overdue'),
        ]).then(([f, a, o]) => {
            if (ignore) return
            if (!f || !a) setError('載入失敗，請確認網路狀態後再試一次')
            setBoxes(f?.boxes ?? [])
            setOpen(a?.adjustments ?? [])
            setUnpaid(o?.unpaid ?? [])
            setDisabledUnpaid(o?.disabledUnpaid ?? [])
            setUnconfirmed(o?.unconfirmed ?? [])
        })
        return () => {
            ignore = true
        }
    }, [])

    // 已在財務頁時點頁首 ⏰（#stale）或提醒（#open）：網址 # 變了就切到對應分頁
    useEffect(() => {
        const onHash = () => {
            const h = window.location.hash
            if (h === '#stale') setTab('remind')
            else if (h === '#open') setTab('adjust')
        }
        window.addEventListener('hashchange', onHash)
        return () => window.removeEventListener('hashchange', onHash)
    }, [])

    // 選卡盒後載入這盒所有有訂單的玩家（含全數退卡／沒配到者，新增調整用）；用序號忽略快速切盒的舊回應
    const chooseSeq = useRef(0)
    const chooseBox = async (value: string) => {
        const seq = ++chooseSeq.current
        const [saleKind, boxCode] = value ? (value.split(':') as [string, string]) : ['PREORDER', '']
        setForm((f) => ({ ...f, boxCode, saleKind, userId: '' }))
        setPlayers([])
        if (!boxCode) return
        const enc = encodeURIComponent(boxCode)
        if (saleKind === 'BOX_PREORDER') {
            // 整盒預購：有配到盒子的群友
            const data = await getJson(`/api/admin/boxes/${enc}/box-preorder`)
            if (seq !== chooseSeq.current) return
            const orders: { userId: string; name: string; allocated: number }[] = data?.orders ?? []
            setPlayers(orders.filter((o) => o.allocated > 0).map((o) => ({ userId: o.userId, name: o.name })))
            return
        }
        const data = await getJson(`/api/admin/boxes/${enc}/player-bills?includeEmpty=1`)
        if (seq !== chooseSeq.current) return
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
                await notify(`${failLabel}: ${data.error}`, { title: '操作失敗' })
                return false
            }
            await load()
            return true
        } catch (e) {
            console.error(e)
            await notify(`${failLabel}，請確認網路狀態`, { title: '操作失敗' })
            return false
        } finally {
            setBusy(false)
        }
    }

    const handleClose = async (a: Adjustment) => {
        const refund = a.amount < 0
        const what = refund ? `已退款 ${formatPrice(-a.amount)} 給 ${a.userName}` : `已收到 ${a.userName} 補繳 ${formatPrice(a.amount)}`
        if (
            !(await ask(`確定標記${what}？\n此為記帳標記（系統不會自動轉帳），確認後會移到「已結清」。`, {
                title: refund ? '標記已退款' : '標記已收到',
                confirmText: refund ? '標記已退款' : '標記已收到',
                cancelText: refund ? '還沒退' : '還沒收到',
            }))
        )
            return
        await post(`/api/admin/adjustments/${a.id}`, { note: closeNotes[a.id] ?? '' }, '結清失敗')
    }

    // 同一盒一次結清（只在全是退款或全是補收時出現）
    const handleCloseGroup = async (userName: string, boxCode: string, items: Adjustment[], key: string) => {
        const refund = items[0].amount < 0
        const total = items.reduce((sum, a) => sum + Math.abs(a.amount), 0)
        const what = refund ? `已退款給 ${userName}` : `已收到 ${userName} 補繳`
        const confirmed = await ask(`確定將 ${boxCode} 的 ${items.length} 筆全部標記${what}？\n合計 ${formatPrice(total)}`, {
            title: '一次標記結清',
            confirmText: refund ? '全部標記已退款' : '全部標記已收到',
            cancelText: '先不結清',
        })
        if (!confirmed) return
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

    if (!boxes || !open || !unpaid) return <div className="p-8 text-center text-gray-500">載入財務資料中...</div>

    // 未結清依玩家分組，玩家底下再依卡盒分組
    type BoxGroup = { boxCode: string; boxName: string; items: Adjustment[]; refund: number; charge: number }
    // stale：開立超過 7 天還沒結清的筆數；oldestDays：最久的一筆開立幾天（收合時標在玩家那一行）
    const byPlayer = new Map<
        string,
        { name: string; count: number; stale: number; oldestDays: number; refund: number; charge: number; boxes: Map<string, BoxGroup> }
    >()
    for (const a of open) {
        const p = byPlayer.get(a.userId) ?? {
            name: a.userName,
            count: 0,
            stale: 0,
            oldestDays: 0,
            refund: 0,
            charge: 0,
            boxes: new Map<string, BoxGroup>(),
        }
        const g = p.boxes.get(a.boxCode) ?? { boxCode: a.boxCode, boxName: a.boxName, items: [], refund: 0, charge: 0 }
        g.items.push(a)
        p.count += 1
        const days = daysSince(a.createdAt)
        if (days >= STALE_DAYS) p.stale += 1
        p.oldestDays = Math.max(p.oldestDays, days)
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
    // 目前分頁：選過就用選的；沒選過看網址（頁首 ⏰ 連到 #stale、提醒連到 #open），否則開有事的那一頁
    const hash = typeof window === 'undefined' ? '' : window.location.hash
    const currentTab: Tab =
        tab ??
        (hash === '#stale' ? 'remind' : hash === '#open' ? 'adjust' : unpaid.length > 0 || unconfirmed.length > 0 ? 'remind' : open.length > 0 ? 'adjust' : 'boxes')
    // 待收・催繳分頁標籤數量：只有待確認收款顯示筆數；若有催結帳則顯示去重人數
    const remindBadge =
        unconfirmed.length > 0 && unpaid.length === 0
            ? `${unconfirmed.length} 筆`
            : unconfirmed.length > 0 || unpaid.length > 0
              ? `${countPeople([...unpaid, ...unconfirmed])} 位`
              : ''
    const totalUnconfirmed = boxes.reduce((s, b) => s + b.unconfirmedTotal, 0)
    const totalUnconfirmedCount = boxes.reduce((s, b) => s + b.unconfirmedCount, 0)
    const totalRefund = open.filter((a) => a.amount < 0).reduce((s, a) => s - a.amount, 0)
    const totalCharge = open.filter((a) => a.amount > 0).reduce((s, a) => s + a.amount, 0)
    // 待結帳：只算已定版的卡盒（未定版的價格還會變，另外列盒數）
    const lockedPending = boxes.filter((b) => b.pricesLockedAt && b.pendingCheckoutCount > 0)
    const pendingTotal = lockedPending.reduce((s, b) => s + b.pendingCheckoutTotal, 0)
    const pendingPlayers = lockedPending.filter((b) => b.kind !== 'SHOP').reduce((s, b) => s + b.pendingCheckoutCount, 0)
    const pendingShopOrders = lockedPending.filter((b) => b.kind === 'SHOP').reduce((s, b) => s + b.pendingCheckoutCount, 0)
    const unlockedPendingBoxes = boxes.filter((b) => !b.pricesLockedAt && b.pendingCheckoutCount > 0).length
    // 未結清的玩家：有超過 7 天的排前面（依最久的天數）
    const openPlayers = [...byPlayer.entries()].sort(([, a], [, b]) => Number(b.stale > 0) - Number(a.stale > 0) || b.oldestDays - a.oldestDays)
    const field = 'w-full text-sm border rounded-lg px-2 py-1.5 bg-gray-50'
    // 新增調整缺填提示：列出還沒填好的欄位，按鈕下方顯示
    const amountNum = Number(form.amount)
    const validAmount = Number.isInteger(amountNum) && amountNum > 0
    const formMissing = [
        !form.boxCode && '卡盒',
        !form.userId && '群友',
        !validAmount && '金額（正整數）',
        !form.reason.trim() && '原因',
    ].filter(Boolean) as string[]
    const formValid = formMissing.length === 0
    const amtText = validAmount ? ` ${formatPrice(amountNum)}` : ''
    const createLabel = form.direction === 'REFUND' ? `記一筆退款${amtText}（我們欠）` : `記一筆補收${amtText}（群友欠）`
    // 還有事要處理的卡盒：還沒公布配卡、有人待結帳、有人待確認收款、有未結清的退款 / 補收
    const isActiveBox = (b: BoxSummary) => !b.allocatedAt || b.pendingCheckoutCount > 0 || b.unconfirmedCount > 0 || b.openCount > 0
    const activeBoxes = boxes.filter(isActiveBox)
    const boxKw = boxQuery.trim().toLowerCase()
    const shownBoxes = boxKw
        ? boxes.filter((b) => `${b.code} ${b.name}`.toLowerCase().includes(boxKw))
        : showAllBoxes
          ? boxes
          : activeBoxes
    const hiddenBoxCount = boxes.length - activeBoxes.length

    return (
        <main className="min-h-screen bg-gray-100 pb-12 text-gray-800">
            <AdminHeader title="💵 財務" subtitle="結帳金額、收款與退款補收" backHref="/admin" />

            <div className="max-w-2xl mx-auto p-4 space-y-4">
                {error && <div className="bg-red-50 border border-red-200 text-red-700 text-sm p-3 rounded-lg">{error}</div>}

                {/* 總覽：待確認收款、待結帳、待退款、待補繳 */}
                <div className="grid grid-cols-2 gap-2">
                    <button
                        onClick={() => setTab('remind')}
                        className="text-left bg-white rounded-xl shadow-sm p-2.5 border border-sky-200 hover:bg-sky-50"
                    >
                        <div className="text-[11px] text-gray-500">待確認收款</div>
                        <div className="text-lg font-black text-sky-700">{formatPrice(totalUnconfirmed)}</div>
                        <div className="text-[10px] text-gray-400">
                            {totalUnconfirmedCount > 0 ? `${totalUnconfirmedCount} 筆・群友已結帳` : '目前都已確認'}
                        </div>
                    </button>
                    <button
                        onClick={() => setTab('boxes')}
                        className="text-left bg-white rounded-xl shadow-sm p-2.5 border border-amber-200 hover:bg-amber-50"
                    >
                        <div className="text-[11px] text-gray-500">待結帳</div>
                        <div className="text-lg font-black text-amber-700">{formatPrice(pendingTotal)}</div>
                        <div className="text-[10px] text-gray-400">
                            {pendingPlayers} 人・已定版
                            {pendingShopOrders > 0 && `、群內現貨 ${pendingShopOrders} 張訂單`}
                            {unlockedPendingBoxes > 0 && `，另 ${unlockedPendingBoxes} 盒未定版`}
                        </div>
                    </button>
                    <button
                        onClick={() => setTab('adjust')}
                        className="text-left bg-white rounded-xl shadow-sm p-2.5 border border-emerald-200 hover:bg-emerald-50"
                    >
                        <div className="text-[11px] text-gray-500">待退給群友</div>
                        <div className="text-lg font-black text-emerald-700">{formatPrice(totalRefund)}</div>
                        <div className="text-[10px] text-gray-400">我們欠</div>
                    </button>
                    <button
                        onClick={() => setTab('adjust')}
                        className="text-left bg-white rounded-xl shadow-sm p-2.5 border border-red-200 hover:bg-red-50"
                    >
                        <div className="text-[11px] text-gray-500">待群友補繳</div>
                        <div className="text-lg font-black text-red-600">{formatPrice(totalCharge)}</div>
                        <div className="text-[10px] text-gray-400">群友欠</div>
                    </button>
                </div>

                {/* 分頁：依要做的事分開，有事的標數量 */}
                <div role="tablist" className="grid grid-cols-4 bg-white rounded-xl shadow-sm border border-slate-200 p-1 text-sm">
                    {(
                        [
                            ['remind', '待收・催繳', remindBadge],
                            ['adjust', '退款・補收', open.length > 0 ? `${open.length} 筆` : ''],
                            ['boxes', '各卡盒', ''],
                            ['closed', '已結清', ''],
                        ] as const
                    ).map(([key, label, count]) => (
                        <button
                            key={key}
                            role="tab"
                            aria-selected={currentTab === key}
                            onClick={() => setTab(key)}
                            className={`py-1.5 px-1 rounded-lg font-bold leading-tight ${
                                currentTab === key ? 'bg-slate-800 text-white' : 'text-slate-600 hover:bg-slate-50'
                            }`}
                        >
                            {label}
                            {count && <span className="block text-[10px] font-normal opacity-80">{count}</span>}
                        </button>
                    ))}
                </div>

                {currentTab === 'remind' && <StaleSection unpaid={unpaid} disabledUnpaid={disabledUnpaid} unconfirmed={unconfirmed} />}

                {/* 退款・補收（還沒交付的）：依玩家 */}
                {currentTab === 'adjust' && (
                <section id="open" className="bg-white rounded-xl shadow-sm border border-slate-200 scroll-mt-28">
                    <div className="flex items-center justify-between gap-2 px-4 pt-4 pb-2">
                        <div className="min-w-0">
                            <h2 className="font-bold text-sm text-slate-700">🧾 待退款 / 待補收（{open.length} 筆）</h2>
                            <p className="text-[11px] text-gray-500">錢交付後按「已退款」或「已收到」，就會移到「已結清」</p>
                        </div>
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
                                針對<strong>個別群友</strong>記一筆退款或補收，例如卡況折價、已付款的卡無法交付、運費、多收或少收。
                                「修正價格」的退款與庫存補結帳由系統自動記錄，不用在這裡新增。原因會顯示在群友的「我的訂單」。
                            </p>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs text-gray-600">
                                <label className="space-y-1">
                                    <span>卡盒</span>
                                    <select value={form.boxCode ? `${form.saleKind}:${form.boxCode}` : ''} onChange={(e) => chooseBox(e.target.value)} className={field}>
                                        <option value="">請選擇</option>
                                        {boxes
                                            .filter((b) => b.kind === 'PREORDER' || (b.kind === 'BOX_PREORDER' && b.allocatedAt))
                                            .map((b) => (
                                                <option key={`${b.kind}:${b.code}`} value={`${b.kind}:${b.code}`}>
                                                    {b.code} {b.name}
                                                    {b.kind === 'BOX_PREORDER' ? '（🔒 整盒預購）' : ''}
                                                </option>
                                            ))}
                                    </select>
                                </label>
                                <label className="space-y-1">
                                    <span>群友</span>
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
                                        <option value="REFUND">退款給群友（我們欠）</option>
                                        <option value="CHARGE">群友補繳（群友欠）</option>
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
                                <span>原因（會顯示給群友）</span>
                                <input
                                    value={form.reason}
                                    onChange={(e) => setForm((f) => ({ ...f, reason: e.target.value }))}
                                    className={field}
                                />
                            </label>
                            <button
                                onClick={handleCreate}
                                disabled={busy || !formValid}
                                className="w-full bg-slate-800 hover:bg-slate-900 text-white py-2.5 rounded-lg font-bold text-sm disabled:opacity-40"
                            >
                                {createLabel}
                            </button>
                            {!formValid && <p className="text-xs text-slate-500">還沒填：{formMissing.join('、')}</p>}
                        </div>
                    )}

                    {byPlayer.size === 0 ? (
                        <p className="text-xs text-gray-400 text-center py-6">目前沒有待退款或待補收。</p>
                    ) : (
                        <div className="divide-y">
                            {openPlayers.map(([userId, p]) => {
                                const isOpen = expanded.has(userId)
                                return (
                                    <div key={userId}>
                                        {/* 收合時兩行（手機不擠壓暱稱） */}
                                        <button
                                            onClick={() => toggleExpanded(userId)}
                                            aria-expanded={isOpen}
                                            className="w-full px-4 py-3 text-left hover:bg-gray-50 space-y-1"
                                        >
                                            <div className="flex items-center gap-2">
                                                <span className="text-gray-400 text-xs w-3 shrink-0">{isOpen ? '▼' : '▶'}</span>
                                                <span className="font-bold flex-1 min-w-0 truncate">{p.name}</span>
                                                {p.stale > 0 && (
                                                    <span className="text-[10px] shrink-0 bg-amber-100 text-amber-800 px-1.5 py-0.5 rounded font-bold">
                                                        ⏰ {p.oldestDays} 天
                                                    </span>
                                                )}
                                            </div>
                                            <div className="pl-5 flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-xs">
                                                <span className="shrink-0">{owe(p.refund, p.charge)}</span>
                                                <span className="text-[11px] text-gray-400 truncate">
                                                    {p.count} 筆（{[...p.boxes.keys()].join('、')}）
                                                </span>
                                            </div>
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
                                                                            {daysSince(a.createdAt) >= STALE_DAYS && (
                                                                                <span className="ml-1 text-amber-700 font-bold">⏰ {daysSince(a.createdAt)} 天</span>
                                                                            )}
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
                                                                            className="shrink-0 bg-slate-800 hover:bg-slate-900 text-white px-3 py-1.5 rounded-lg font-bold disabled:opacity-40"
                                                                        >
                                                                            {a.amount < 0 ? '✓ 標記已退款' : '✓ 標記已收到'}
                                                                        </button>
                                                                    </div>
                                                                </div>
                                                            ))}
                                                            {/* 同一盒多筆、全是退款或全是補收：一次結清 */}
                                                            {canBatch && (
                                                                <div className="flex flex-col sm:flex-row sm:items-center gap-2 text-xs border border-dashed border-slate-300 rounded-lg p-2">
                                                                    <input
                                                                        value={groupNotes[key] ?? ''}
                                                                        onChange={(e) => setGroupNotes((prev) => ({ ...prev, [key]: e.target.value }))}
                                                                        placeholder="一次結清的備註（選填）"
                                                                        aria-label={`${g.boxCode} 一次結清備註`}
                                                                        className="w-full sm:flex-1 min-w-0 border rounded px-2 py-1.5 bg-white"
                                                                    />
                                                                    <button
                                                                        onClick={() => handleCloseGroup(p.name, g.boxCode, g.items, key)}
                                                                        disabled={busy}
                                                                        className="w-full sm:w-auto shrink-0 bg-white border border-slate-800 hover:bg-slate-50 text-slate-800 px-3 py-1.5 rounded-lg font-bold disabled:opacity-40"
                                                                    >
                                                                        這盒全部標記{refund ? '已退款' : '已收到'}（{g.items.length} 筆）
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
                )}

                {/* 各卡盒 */}
                {currentTab === 'boxes' && (
                <section className="bg-white rounded-xl shadow-sm border border-slate-200">
                    <h2 className="font-bold text-sm text-slate-700 px-4 pt-4 pb-2">
                        📦 各卡盒
                        {!showAllBoxes && !boxKw && boxes.length > 0 && <span className="ml-1 font-normal text-[11px] text-gray-400">（只列還有事要處理的）</span>}
                    </h2>
                    {boxes.length > 0 && (
                        <div className="px-4 pb-2">
                            <input
                                value={boxQuery}
                                onChange={(e) => setBoxQuery(e.target.value)}
                                placeholder="搜尋卡盒代號或名稱（搜全部卡盒）"
                                aria-label="搜尋卡盒代號或名稱"
                                className="w-full text-base sm:text-sm border rounded-lg px-3 py-1.5 bg-gray-50"
                            />
                        </div>
                    )}
                    {boxes.length === 0 ? (
                        <p className="text-xs text-gray-400 text-center py-6">還沒有任何訂單。</p>
                    ) : (
                        <div className="divide-y text-xs">
                            {shownBoxes.length === 0 && (
                                <p className="px-4 py-3 text-gray-400">{boxKw ? '沒有符合的卡盒。' : '所有卡盒都已結帳、結清。'}</p>
                            )}
                            {shownBoxes.map((b) => (
                                <Link
                                    key={`${b.code}:${b.kind}`}
                                    href={
                                        b.kind === 'SHOP'
                                            ? `/admin/shop-orders/${encodeURIComponent(b.code)}`
                                            : b.kind === 'BOX_PREORDER'
                                              ? `/admin/box-preorder/${encodeURIComponent(b.code)}`
                                              : `/admin/bills/${encodeURIComponent(b.code)}`
                                    }
                                    className="block px-4 py-3 space-y-1 hover:bg-slate-50 transition-colors"
                                >
                                    <div className="flex items-baseline justify-between gap-2">
                                        <span className="flex items-baseline gap-1.5 min-w-0">
                                            {b.kind === 'SHOP' && (
                                                <span className="shrink-0 text-[11px] font-bold bg-violet-100 text-violet-800 px-1.5 py-0.5 rounded">群內現貨</span>
                                            )}
                                            {b.kind === 'BOX_PREORDER' && (
                                                <span className="shrink-0 text-[11px] font-bold bg-amber-100 text-amber-800 px-1.5 py-0.5 rounded">🔒 整盒預購</span>
                                            )}
                                            <span className="font-bold text-sm truncate">
                                                {b.code} {b.name}
                                            </span>
                                        </span>
                                        <span className="shrink-0 text-sm font-black text-slate-800">
                                            淨額 {formatPrice(b.net)} <span className="text-gray-400 font-normal">→</span>
                                        </span>
                                    </div>
                                    <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-gray-500">
                                        <span>
                                            已結帳 {b.checkedOutCount} {b.kind === 'SHOP' ? '張訂單' : '人'}・{formatPrice(b.checkedOutTotal)}
                                        </span>
                                        {b.unconfirmedCount > 0 && (
                                            <span className="bg-sky-100 text-sky-800 font-bold px-1.5 py-0.5 rounded text-[11px]">
                                                ● 待確認收款 {b.unconfirmedCount} {b.kind === 'SHOP' ? '筆' : '人'}
                                            </span>
                                        )}
                                        {b.allocatedAt ? (
                                            <span className={b.pendingCheckoutCount > 0 ? 'text-amber-700' : ''}>
                                                待結帳 {b.pendingCheckoutCount} {b.kind === 'SHOP' ? '張訂單' : '人'}
                                                {b.pendingCheckoutCount > 0 &&
                                                    `・${b.pricesLockedAt ? '' : '預估 '}${formatPrice(b.pendingCheckoutTotal)}` +
                                                        (b.pendingUnpricedQty > 0 ? `（${b.pendingUnpricedQty} 張未定價）` : '')}
                                                {!b.pricesLockedAt && '（尚未定版）'}
                                            </span>
                                        ) : (
                                            <span>{b.kind === 'BOX_PREORDER' ? '尚未公布到貨' : '尚未公布配卡'}</span>
                                        )}
                                        {b.openRefund > 0 && <span className="text-emerald-700">待退款 {formatPrice(b.openRefund)}</span>}
                                        {b.openCharge > 0 && <span className="text-red-600">待補收 {formatPrice(b.openCharge)}</span>}
                                    </div>
                                </Link>
                            ))}
                        </div>
                    )}
                    {hiddenBoxCount > 0 && !boxKw && (
                        <button
                            onClick={() => setShowAllBoxes((v) => !v)}
                            className="w-full border-t px-4 py-2 text-xs text-gray-500 hover:bg-gray-50"
                        >
                            {showAllBoxes ? '只顯示還有事要處理的 ▲' : `顯示全部卡盒（另有 ${hiddenBoxCount} 盒已結帳、結清）▼`}
                        </button>
                    )}
                    <p className="px-4 pb-3 pt-2 text-[10px] text-gray-400">
                        淨額 = 已結帳金額 + 所有退款與補收（含還沒交付的）；全部結清後就是這盒實際收到的金額。待結帳金額依目前定價計算。
                    </p>
                </section>
                )}

                {/* 已結清紀錄（篩選、載入更多） */}
                {currentTab === 'closed' && <ClosedRecords boxes={boxes} refreshKey={refreshKey} />}
            </div>
        </main>
    )
}
