'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useParams } from 'next/navigation'
import { canPlayerCancelTicket, getBoxPhase, getBoxStatusBadge, isAddonTicket, isPreorderOpen } from '@/lib/box-status'
import { loadMe, type Me } from '@/lib/me'
import { computeBill, formatPrice } from '@/lib/bill'
import { cardName } from '@/lib/display-name'
import MemberNotice from '../../member-notice'

// 我的訂單（單一卡盒）：明細與費用合併在同一張表，一張卡（同稀有度）一行
// - 截單前：可直接取消
// - 截單後（加購期間）：加購的卡可直接取消；預購的卡申請退卡，管理員核准後生效
// - 配卡公布後：配到的卡申請退卡；可結帳，結帳後金額鎖定，不能再退卡
//   結帳後又買剩卡：原本的結帳不變，新買的剩卡按「確認補結帳」另外記一筆補繳
// - 已結團（封存）：只能結帳，不能取消、申請或撤回退卡
// - 價格定版前顯示「預估」且不能結帳；結帳後若管理員改價，會出現退款，收到後按「已收到」
// 取消 / 退卡一次選張數；同一張卡有多個號碼牌時，先處理排在最後面的號碼牌

type Checkout = { checkedOutAt: string; checkoutTotal: number | null } | null
type Adjustment = { id: number; amount: number; reason: string; status: string; createdAt: string; closeNote: string | null }
// 公布配卡後管理員調低開出張數的紀錄（含原因）
type QtyChange = { skuId: number; before: number | null; after: number | null; reason: string; createdAt: string }
// 定版後管理員的改價（修正價格 / 行情調整），還沒結帳的卡顯示說明
type PriceChange = {
    skuId: number
    kind: 'CORRECTION' | 'MARKET'
    before: number | null
    after: number | null
    reason: string
    createdAt: string
}

type LoadResult = {
    box: any
    tickets: any[]
    checkout: Checkout
    adjustments: Adjustment[]
    qtyChanges: QtyChange[]
    priceChanges: PriceChange[]
    error: string
}

async function loadOrder(code: string): Promise<LoadResult> {
    const empty = { box: null, tickets: [], checkout: null, adjustments: [], qtyChanges: [], priceChanges: [] }
    try {
        // 只載入卡盒基本資料與自己的明細，不需要整份卡表
        const res = await fetch(`/api/my/orders/${encodeURIComponent(code)}`)
        const data = await res.json()
        if (data.success) {
            return {
                box: data.box,
                tickets: data.tickets,
                checkout: data.checkout,
                adjustments: data.adjustments,
                qtyChanges: data.qtyChanges ?? [],
                priceChanges: data.priceChanges ?? [],
                error: '',
            }
        }
        return { ...empty, error: data.error }
    } catch (e) {
        console.error(e)
        return { ...empty, error: '載入失敗，請稍後再試' }
    }
}

// 改價說明，依時間先後，例如「行情調整 ↓ $100 → $80：原因」「修正價格 ↓ $80 → $70：原因」
function PriceChangeNotes({ changes }: { changes: PriceChange[] }) {
    if (changes.length === 0) return null
    return (
        <div className="space-y-0.5">
            {changes.map((c, i) => {
                const down = c.before !== null && c.after !== null && c.after < c.before
                return (
                    <p
                        key={i}
                        className={`text-[11px] rounded px-1.5 py-0.5 ${down ? 'text-emerald-800 bg-emerald-50' : 'text-orange-800 bg-orange-50'}`}
                    >
                        {down ? '↓' : '↑'} {c.kind === 'MARKET' ? '行情調整' : '修正價格'} {c.before === null ? '—' : formatPrice(c.before)} → {c.after === null ? '—' : formatPrice(c.after)}
                        （{new Date(c.createdAt).toLocaleDateString()}）{c.reason && `：${c.reason}`}
                    </p>
                )
            })}
        </div>
    )
}

// 調低開出張數的說明，例如「開出張數 5 → 3：原因」
function QtyChangeNotes({ changes }: { changes: QtyChange[] }) {
    if (changes.length === 0) return null
    return (
        <div className="space-y-0.5">
            {changes.map((c, i) => (
                <p key={i} className="text-[11px] text-amber-800 bg-amber-50 rounded px-1.5 py-0.5">
                    ⚠️ 開出張數 {c.before ?? '—'} → {c.after ?? '未填'}（{new Date(c.createdAt).toLocaleDateString()}）：{c.reason}
                </p>
            ))}
        </div>
    )
}

type SkuGroup = { skuId: number; cardNumber: string; name: string; rarity: string; pulledQty: number | null; tickets: any[] }

// 依品項分組，依卡號排序，同卡號依品項建立順序（與費用明細一致）
function groupBySku(tickets: any[]): SkuGroup[] {
    const map = new Map<number, SkuGroup>()
    for (const t of tickets) {
        const g: SkuGroup = map.get(t.skuId) ?? {
            skuId: t.skuId,
            cardNumber: t.sku.card.cardNumber,
            name: cardName(t.sku.card),
            rarity: t.sku.rarity,
            pulledQty: t.sku.pulledQty,
            tickets: [],
        }
        g.tickets.push(t)
        map.set(t.skuId, g)
    }
    return [...map.values()].sort((a, b) => a.cardNumber.localeCompare(b.cardNumber) || a.skuId - b.skuId)
}

// 排在越後面的號碼牌越先處理
const latestFirst = (a: any, b: any) => b.ticketNo - a.ticketNo || b.id - a.id

type Panel = { skuId: number; mode: 'cancel' | 'return'; qty: number } | null

export default function MyOrder() {
    const { code } = useParams<{ code: string }>()
    const [box, setBox] = useState<any>(null)
    const [tickets, setTickets] = useState<any[]>([])
    const [checkout, setCheckout] = useState<Checkout>(null)
    const [adjustments, setAdjustments] = useState<Adjustment[]>([])
    const [qtyChanges, setQtyChanges] = useState<QtyChange[]>([])
    const [priceChanges, setPriceChanges] = useState<PriceChange[]>([])
    const [error, setError] = useState('')
    const [loading, setLoading] = useState(true)
    const [me, setMe] = useState<Me | null>(null)
    const [checkingOut, setCheckingOut] = useState(false)
    const [panel, setPanel] = useState<Panel>(null)
    // 多項一次申請退卡：品項 → 要退的張數（null = 沒有在選）
    const [multi, setMulti] = useState<Record<number, number> | null>(null)
    const [busy, setBusy] = useState(false)
    const [showMissed, setShowMissed] = useState(false)

    const apply = (result: LoadResult) => {
        setBox(result.box)
        setTickets(result.tickets)
        setCheckout(result.checkout)
        setAdjustments(result.adjustments)
        setQtyChanges(result.qtyChanges)
        setPriceChanges(result.priceChanges)
        setError(result.error)
        setLoading(false)
    }
    const reload = async () => apply(await loadOrder(code))

    useEffect(() => {
        let ignore = false
        Promise.all([loadOrder(code), loadMe()]).then(([result, user]) => {
            if (ignore) return
            setMe(user)
            apply(result)
        })
        return () => {
            ignore = true
        }
    }, [code])

    const phase = box ? getBoxPhase(box) : 'OTHER'
    const isPreorder = box ? isPreorderOpen(box) : false
    const approved = me?.status === 'APPROVED'
    const isPublished = !!box?.allocatedAt
    const isArchived = box?.status === 'ARCHIVED'
    const canCancel = (t: any) => approved && !t.isAllocated && canPlayerCancelTicket(t, box)
    // 可申請退卡：不能直接取消、預購期間外、未結帳、沒有審核中；配卡公布後只有配到的卡要退
    const canReturn = (t: any) =>
        approved && !isArchived && !isPreorder && !checkout && !canCancel(t) && !t.returnRequestedAt && (!isPublished || t.isAllocated)

    // 配到的卡總額：已結帳的卡用鎖定單價，其餘用目前定價
    const bill = computeBill(tickets, isPublished)
    const total = bill.total
    // 這次要結帳的卡：配到、還沒鎖定單價的（第一次結帳是全部；結帳後又買的剩卡要「補結帳」）
    const payBill = computeBill(isPublished ? tickets.filter((t) => t.isAllocated && t.unitPriceSnapshot === null) : [], true)
    const supplement = !!checkout && payBill.totalQty > 0
    const pendingReturnCount = tickets.filter((t) => t.returnRequestedAt).length
    // 價格定版後才是正式價格；定版前都是預估
    const isLocked = !!box?.pricesLockedAt
    // 結帳條件：配卡已公布、價格已定版、要結帳的卡全部已定價、沒有審核中的退卡申請
    const checkoutBlocker = !isPublished
        ? ''
        : !isLocked
          ? '管理員還在定價，定版後才能結帳（目前金額為預估）。'
          : payBill.unpricedQty > 0
          ? `還有 ${payBill.unpricedQty} 張卡尚未定價，管理員定價後才能結帳。`
          : pendingReturnCount > 0
            ? '有退卡申請審核中，審核完成或撤回後才能結帳。'
            : ''
    // 顯示結帳按鈕：還沒結帳，或結帳後有待補結帳的剩卡
    const showCheckout = isPublished && approved && (!checkout || supplement)
    const canCheckout = showCheckout && payBill.totalQty > 0 && !checkoutBlocker

    // 結帳後的退款 / 補繳；實付 = 結帳金額 + 調整（退款為負）
    const openAdjustments = adjustments.filter((a) => a.status === 'OPEN')
    const adjustmentTotal = adjustments.reduce((sum, a) => sum + a.amount, 0)

    const handleConfirmRefund = async (a: Adjustment) => {
        if (!confirm(`確定已收到退款 ${formatPrice(-a.amount)}？`)) return
        try {
            const res = await fetch(`/api/adjustments/${a.id}/confirm`, { method: 'POST' })
            const data = await res.json()
            if (!data.success) {
                alert('確認失敗: ' + data.error)
                return
            }
            await reload()
        } catch (e) {
            console.error(e)
            alert('請求失敗，請確認網路狀態')
        }
    }

    // 下單入口：預購 / 加購 / 剩卡加購期間才顯示
    const orderMoreLabel =
        phase === 'OPEN' ? '預購' : phase === 'ADDON' ? '加購' : phase === 'LEFTOVER' ? '剩卡加購' : null

    // 依序送出多張卡的取消 / 退卡申請 / 撤回；遇到失敗就停下並提示
    const runBatch = async (list: any[], request: (t: any) => Promise<Response>, verb: string) => {
        setBusy(true)
        let done = 0
        try {
            for (const t of list) {
                const res = await request(t)
                const data = await res.json()
                if (!data.success) {
                    alert(`${verb}失敗（已完成 ${done} 張）: ${data.error}`)
                    break
                }
                done++
            }
        } catch (e) {
            console.error(e)
            alert(`${verb}請求失敗（已完成 ${done} 張），請確認網路狀態`)
        } finally {
            setPanel(null)
            await reload()
            setBusy(false)
        }
    }

    // 一次送出 / 撤回多張退卡申請（可跨品項，伺服器同一筆交易處理：全部成功或全部不動）
    const sendReturnRequests = async (ticketIds: number[], withdraw: boolean) => {
        const verb = withdraw ? '撤回' : '申請退卡'
        setBusy(true)
        try {
            const res = await fetch(`/api/box/${encodeURIComponent(code)}/return-requests`, {
                method: withdraw ? 'DELETE' : 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ ticketIds }),
            })
            const data = await res.json()
            if (!data.success) alert(`${verb}失敗: ${data.error}`)
            else setMulti(null)
        } catch (e) {
            console.error(e)
            alert(`${verb}請求失敗，請確認網路狀態`)
        } finally {
            setPanel(null)
            await reload()
            setBusy(false)
        }
    }

    // 某個品項要退的號碼牌：先退排在最後面的
    const returnTicketsOf = (g: SkuGroup, qty: number) => g.tickets.filter(canReturn).sort(latestFirst).slice(0, qty)

    const submitMulti = async () => {
        if (!multi) return
        const picked = groupBySku(tickets)
            .map((g) => ({ g, qty: multi[g.skuId] ?? 0 }))
            .filter((x) => x.qty > 0)
        const ids = picked.flatMap((x) => returnTicketsOf(x.g, x.qty).map((t) => t.id))
        if (ids.length === 0) return
        const lines = picked.map((x) => `・${x.g.name} (${x.g.rarity}) × ${x.qty}`).join('\n')
        const promote = isPublished ? '\n退回的卡會遞補給排在後面的其他玩家。' : ''
        if (!confirm(`確定申請退回以下 ${ids.length} 張？\n${lines}\n\n管理員核准後才會生效。${promote}`)) return
        await sendReturnRequests(ids, false)
    }

    const withdrawAll = async () => {
        const list = tickets.filter((t) => t.returnRequestedAt)
        if (!confirm(`確定撤回全部 ${list.length} 張的退卡申請？`)) return
        await sendReturnRequests(
            list.map((t) => t.id),
            true
        )
    }

    const submitPanel = async (g: SkuGroup) => {
        if (!panel) return
        const label = `「${g.name} (${g.rarity})」${panel.qty} 張`
        if (panel.mode === 'cancel') {
            const list = g.tickets.filter(canCancel).sort(latestFirst).slice(0, panel.qty)
            if (!confirm(`確定取消${label}？\n會先取消排在最後面的號碼牌；取消後重新登記會排到最後面。`)) return
            await runBatch(list, (t) => fetch(`/api/tickets/${t.id}/cancel`, { method: 'POST' }), '取消')
        } else {
            const list = returnTicketsOf(g, panel.qty)
            const promote = isPublished ? '，退回的卡會遞補給排在後面的其他玩家' : ''
            if (!confirm(`確定申請退回${label}？\n管理員核准後才會生效${promote}。`)) return
            await sendReturnRequests(
                list.map((t) => t.id),
                false
            )
        }
    }

    const withdrawReturns = async (g: SkuGroup) => {
        const list = g.tickets.filter((t) => t.returnRequestedAt)
        if (!confirm(`確定撤回「${g.name} (${g.rarity})」${list.length} 張的退卡申請？`)) return
        await sendReturnRequests(
            list.map((t) => t.id),
            true
        )
    }

    const handleCheckout = async () => {
        const message = supplement
            ? `確定補結帳剩卡？\n${payBill.totalQty} 張剩卡，共 ${formatPrice(payBill.total)}\n原本的結帳金額不變，這筆會另外記成一筆補繳，付款後由管理員確認。`
            : `確定結帳？\n${payBill.totalQty} 張卡，共 ${formatPrice(payBill.total)}\n結帳後金額不再變動，也不能再申請退卡。`
        if (!confirm(message)) return
        setCheckingOut(true)
        try {
            const res = await fetch(`/api/box/${encodeURIComponent(code)}/checkout`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ expectedTotal: payBill.total }),
            })
            const data = await res.json()
            alert(data.success ? data.message : '結帳失敗: ' + data.error)
            // 成功或價格變動都重新載入，讓畫面顯示最新金額
            await reload()
        } catch (e) {
            console.error(e)
            alert('結帳請求失敗，請確認網路狀態')
        } finally {
            setCheckingOut(false)
        }
    }

    if (loading) return <div className="p-8 text-center text-gray-500">載入訂單中...</div>

    if (error || !box) {
        return (
            <div className="p-8 text-center space-y-4">
                <p className="text-gray-500">{error || '找不到此卡盒'}</p>
                <Link href="/orders" className="text-emerald-600 underline text-sm">回到我的訂單</Link>
            </div>
        )
    }

    const badge = getBoxStatusBadge(box)
    const groups = groupBySku(tickets)
    // 計費的卡：公布前是全部，公布後是配到的；沒配到的另外收在下方
    const billedGroups = groups
        .map((g) => ({ ...g, billed: isPublished ? g.tickets.filter((t) => t.isAllocated) : g.tickets }))
        .filter((g) => g.billed.length > 0)
    const missedGroups = isPublished
        ? groups
              .map((g) => ({ ...g, missed: g.tickets.filter((t) => !t.isAllocated) }))
              .filter((g) => g.missed.length > 0)
        : []
    const missedQty = missedGroups.reduce((sum, g) => sum + g.missed.length, 0)
    // 可以申請退卡的品項數；多項一次申請時選了幾張、幾項
    const returnableGroupCount = billedGroups.filter((g) => g.tickets.some(canReturn)).length
    const multiQty = multi ? Object.values(multi).reduce((sum, n) => sum + n, 0) : 0
    const multiItems = multi ? Object.values(multi).filter((n) => n > 0).length : 0

    // 一行的價格：單價一致時顯示「單價 × 張數」，有不同的鎖定單價時只顯示小計
    const priceInfo = (billed: any[]) => {
        const prices = billed.map((t) => t.unitPriceSnapshot ?? t.sku.referencePrice)
        const unpriced = prices.filter((p) => p === null).length
        const subtotal = prices.reduce((sum: number, p) => sum + (p ?? 0), 0)
        const uniform = prices.every((p) => p === prices[0])
        return { unpriced, subtotal, unit: uniform ? prices[0] : undefined }
    }

    const ticketChips = (list: any[]) => {
        const nos = [...new Map(list.map((t) => [t.ticketNo, t])).values()].sort((a, b) => a.ticketNo - b.ticketNo)
        return nos.map((t) => {
            const count = list.filter((x) => x.ticketNo === t.ticketNo).length
            const addon = isAddonTicket(t, box)
            return (
                <span
                    key={t.ticketNo}
                    className={`px-1 rounded ${addon ? 'bg-yellow-100 text-yellow-800' : 'bg-blue-50 text-blue-700'}`}
                    title={addon ? '加購' : '預購'}
                >
                    #{t.ticketNo}
                    {count > 1 && `×${count}`}
                </span>
            )
        })
    }

    return (
        <main className="min-h-screen bg-gray-50 pb-32 text-gray-800">
            <header className="bg-emerald-600 text-white p-4 shadow-md sticky top-0 z-10">
                <div className="min-w-0">
                    <h1 className="text-lg font-bold scroll-line">🛒 {box.name}</h1>
                    <p className="text-xs text-emerald-100 scroll-line">
                        盒號 {box.code}・截單 {new Date(box.closeAt).toLocaleString()}
                    </p>
                </div>
                <div className="flex flex-wrap gap-2 mt-3">
                    <Link href="/orders" className="text-xs bg-emerald-700 px-3 py-1.5 rounded font-medium hover:bg-emerald-800">
                        ← 我的訂單
                    </Link>
                </div>
            </header>

            <div className="max-w-md mx-auto p-4 space-y-4">
                <div className="flex items-center justify-between gap-2">
                    <span className={`${badge.className} text-xs font-semibold px-2.5 py-0.5 rounded`}>{badge.label}</span>
                    {approved && orderMoreLabel && (
                        <Link href={`/box/${encodeURIComponent(box.code)}`} className="text-xs text-emerald-700 underline">
                            ＋ {tickets.length > 0 && phase !== 'LEFTOVER' ? '繼續' : '前往'}{orderMoreLabel}
                        </Link>
                    )}
                </div>
                {!approved && <MemberNotice me={me} />}

                {isArchived && (
                    <div className="bg-gray-100 border border-gray-300 text-gray-700 text-sm p-3 rounded-lg">
                        此卡盒已結團。
                        {payBill.totalQty === 0 ? '' : `還沒結帳的話請按下方「${supplement ? '確認補結帳' : '確認結帳'}」，`}
                        除結帳外已無法修改，如有問題請聯絡管理員。
                    </div>
                )}
                {isPublished && tickets.length > 0 && (
                    <div className="bg-emerald-50 border border-emerald-200 rounded-lg p-3 text-sm">
                        配卡結果已公布：訂購 {tickets.length} 張，配到{' '}
                        <strong className="text-emerald-700">{tickets.length - missedQty}</strong> 張
                        {missedQty > 0 && (
                            <>
                                ，<strong className="text-red-600">{missedQty}</strong> 張開出數量不足、沒有配到
                            </>
                        )}
                    </div>
                )}

                {/* 明細與費用 */}
                <section className="bg-white rounded-xl shadow-sm border border-gray-100">
                    <div className="flex items-baseline justify-between px-4 pt-4 pb-2">
                        <h3 className="font-bold text-gray-700">
                            🧾 {isPublished ? '配到的卡' : '訂購明細'}
                            {checkout && (
                                <span className="ml-2 text-xs font-bold bg-emerald-100 text-emerald-800 px-2 py-0.5 rounded">✅ 已結帳</span>
                            )}
                        </h3>
                        <span className="text-[10px] text-gray-400">
                            <span className="bg-blue-50 text-blue-700 px-1 rounded">#預購</span>{' '}
                            <span className="bg-yellow-100 text-yellow-800 px-1 rounded">#加購</span>
                        </span>
                    </div>
                    {/* 多項一次申請退卡、全部撤回 */}
                    {!multi && (returnableGroupCount >= 2 || (pendingReturnCount > 0 && !isArchived)) && (
                        <div className="px-4 pb-2 flex flex-wrap justify-end gap-2 text-xs">
                            {pendingReturnCount > 0 && !isArchived && (
                                <button onClick={withdrawAll} disabled={busy} className="text-gray-600 border border-gray-300 bg-white px-2 py-0.5 rounded">
                                    全部撤回（{pendingReturnCount} 張）
                                </button>
                            )}
                            {returnableGroupCount >= 2 && (
                                <button
                                    onClick={() => {
                                        setPanel(null)
                                        setMulti({})
                                    }}
                                    disabled={busy}
                                    className="text-red-600 border border-red-200 bg-white px-2 py-0.5 rounded font-bold"
                                >
                                    申請退卡（多項）
                                </button>
                            )}
                        </div>
                    )}
                    {multi && (
                        <p className="mx-4 mb-2 text-[11px] text-red-700 bg-red-50 rounded-lg px-2 py-1.5">
                            選擇每一項要退的張數，選好後按下方「申請退卡」一次送出。同一張卡有多個號碼牌時，會先退排在最後面的號碼牌。
                        </p>
                    )}

                    {billedGroups.length === 0 ? (
                        <div className="px-4 pb-4 text-xs text-gray-400 space-y-2">
                            <p>{isPublished ? '這個卡盒沒有配到的卡。' : '這個卡盒目前沒有訂購的卡。'}</p>
                        </div>
                    ) : (
                        <div className="divide-y divide-gray-100">
                            {billedGroups.map((g) => {
                                const p = priceInfo(g.billed)
                                const cancellable = g.tickets.filter(canCancel).length
                                const returnable = g.tickets.filter(canReturn).length
                                const pending = g.tickets.filter((t) => t.returnRequestedAt).length
                                const open = panel?.skuId === g.skuId ? panel : null
                                const max = open ? (open.mode === 'cancel' ? cancellable : returnable) : 0
                                return (
                                    <div key={g.skuId} className="px-4 py-2.5 space-y-1.5">
                                        <div className="flex items-start gap-2">
                                            <div className="flex-1 min-w-0">
                                                <div className="text-sm font-bold truncate">
                                                    {g.name} <span className="text-xs font-normal bg-gray-100 px-1.5 rounded">{g.rarity}</span>
                                                </div>
                                                <div className="flex flex-wrap items-center gap-1 text-[11px] text-gray-500">
                                                    <span className="text-gray-400">{g.cardNumber}</span>
                                                    {ticketChips(g.billed)}
                                                </div>
                                                <QtyChangeNotes changes={qtyChanges.filter((c) => c.skuId === g.skuId)} />
                                                {/* 還沒結帳的卡才顯示改價說明（已結帳的維持結帳時的價格） */}
                                                {g.billed.some((t: { unitPriceSnapshot: number | null }) => t.unitPriceSnapshot === null) && (
                                                    <PriceChangeNotes changes={priceChanges.filter((c) => c.skuId === g.skuId)} />
                                                )}
                                            </div>
                                            <div className="text-right shrink-0">
                                                <div className="text-sm font-bold">
                                                    {p.unpriced === g.billed.length ? (
                                                        <span className="text-gray-400 font-normal">未定價</span>
                                                    ) : (
                                                        formatPrice(p.subtotal)
                                                    )}
                                                </div>
                                                <div className="text-[11px] text-gray-500">
                                                    {p.unit === undefined
                                                        ? `${g.billed.length} 張`
                                                        : `${p.unit === null ? '未定價' : formatPrice(p.unit)} × ${g.billed.length}`}
                                                </div>
                                            </div>
                                        </div>

                                        {/* 多項一次申請退卡：每一項選張數 */}
                                        {multi && returnable > 0 && (
                                            <div className="flex items-center justify-end gap-2 text-xs bg-red-50 rounded-lg p-2">
                                                <span className="flex-1 text-red-700">退幾張（最多 {returnable} 張）</span>
                                                <button
                                                    onClick={() => setMulti({ ...multi, [g.skuId]: Math.max(0, (multi[g.skuId] ?? 0) - 1) })}
                                                    disabled={busy || !(multi[g.skuId] ?? 0)}
                                                    className="w-7 h-7 rounded bg-white border font-bold disabled:opacity-40"
                                                    aria-label={`減少 ${g.name} 退卡張數`}
                                                >
                                                    −
                                                </button>
                                                <span className="w-5 text-center font-bold">{multi[g.skuId] ?? 0}</span>
                                                <button
                                                    onClick={() => setMulti({ ...multi, [g.skuId]: Math.min(returnable, (multi[g.skuId] ?? 0) + 1) })}
                                                    disabled={busy || (multi[g.skuId] ?? 0) >= returnable}
                                                    className="w-7 h-7 rounded bg-white border font-bold disabled:opacity-40"
                                                    aria-label={`增加 ${g.name} 退卡張數`}
                                                >
                                                    +
                                                </button>
                                            </div>
                                        )}

                                        {(cancellable > 0 || returnable > 0 || pending > 0) && !open && !multi && (
                                            <div className="flex flex-wrap items-center justify-end gap-2 text-xs">
                                                {pending > 0 && (
                                                    <span className="flex items-center gap-1">
                                                        <span className="text-amber-700 bg-amber-100 px-1.5 py-0.5 rounded">退卡審核中 {pending} 張</span>
                                                        {!isArchived && (
                                                            <button onClick={() => withdrawReturns(g)} disabled={busy} className="underline text-gray-500">
                                                                撤回
                                                            </button>
                                                        )}
                                                    </span>
                                                )}
                                                {cancellable > 0 && (
                                                    <button
                                                        onClick={() => setPanel({ skuId: g.skuId, mode: 'cancel', qty: 1 })}
                                                        disabled={busy}
                                                        className="text-red-600 border border-red-200 bg-white px-2 py-0.5 rounded"
                                                    >
                                                        取消
                                                    </button>
                                                )}
                                                {returnable > 0 && (
                                                    <button
                                                        onClick={() => setPanel({ skuId: g.skuId, mode: 'return', qty: 1 })}
                                                        disabled={busy}
                                                        className="text-red-600 border border-red-200 bg-white px-2 py-0.5 rounded"
                                                    >
                                                        申請退卡
                                                    </button>
                                                )}
                                            </div>
                                        )}

                                        {/* 選張數：取消 / 申請退卡 */}
                                        {open && (
                                            <div className="flex items-center justify-end gap-2 text-xs bg-red-50 rounded-lg p-2">
                                                <span className="flex-1 text-red-700">
                                                    {open.mode === 'cancel' ? '取消' : '申請退卡'}（最多 {max} 張）
                                                </span>
                                                <button
                                                    onClick={() => setPanel({ ...open, qty: Math.max(1, open.qty - 1) })}
                                                    disabled={busy || open.qty <= 1}
                                                    className="w-7 h-7 rounded bg-white border font-bold disabled:opacity-40"
                                                    aria-label="減少張數"
                                                >
                                                    −
                                                </button>
                                                <span className="w-5 text-center font-bold">{open.qty}</span>
                                                <button
                                                    onClick={() => setPanel({ ...open, qty: Math.min(max, open.qty + 1) })}
                                                    disabled={busy || open.qty >= max}
                                                    className="w-7 h-7 rounded bg-white border font-bold disabled:opacity-40"
                                                    aria-label="增加張數"
                                                >
                                                    +
                                                </button>
                                                <button
                                                    onClick={() => submitPanel(g)}
                                                    disabled={busy}
                                                    className="bg-red-600 text-white px-3 py-1 rounded font-bold disabled:opacity-50"
                                                >
                                                    {busy ? '處理中...' : '確定'}
                                                </button>
                                                <button onClick={() => setPanel(null)} disabled={busy} className="text-gray-500 underline">
                                                    關閉
                                                </button>
                                            </div>
                                        )}
                                    </div>
                                )
                            })}
                        </div>
                    )}

                    {/* 合計 */}
                    {bill.totalQty > 0 && (
                        <div className="border-t px-4 py-3 space-y-1">
                            <div className="flex items-baseline justify-between">
                                <span className="text-sm text-gray-600">合計 {bill.totalQty} 張</span>
                                {bill.total === 0 && bill.unpricedQty > 0 ? (
                                    <span className="text-sm font-bold text-gray-400">尚未定價</span>
                                ) : (
                                    <span className="text-xl font-black text-emerald-700">{formatPrice(total)}</span>
                                )}
                            </div>
                            <p className="text-[10px] text-gray-400">
                                {checkout
                                    ? `已於 ${new Date(checkout.checkedOutAt).toLocaleString()} 結帳，金額已確定；之後若降價會另外退款。` +
                                      (supplement ? `其中 ${payBill.totalQty} 張是結帳後買的剩卡，請按下方「確認補結帳」。` : '')
                                    : !isLocked
                                      ? `預估金額：價格尚未定版，可能還會調整${isPublished ? '' : '，實際以配到的卡為準'}。`
                                      : isPublished
                                        ? '依配到的卡與定版價格計算。'
                                        : '依目前訂購的卡計算，實際以配到的卡為準。'}
                                {bill.unpricedQty > 0 && ` 其中 ${bill.unpricedQty} 張尚未定價，未計入金額。`}
                            </p>
                        </div>
                    )}
                </section>

                {/* 結帳後的退款 / 補繳 */}
                {adjustments.length > 0 && (
                    <section className="bg-white rounded-xl shadow-sm border border-gray-100">
                        <div className="flex items-baseline justify-between px-4 pt-4 pb-2">
                            <h3 className="font-bold text-gray-700">💵 退款與補繳</h3>
                            {openAdjustments.length > 0 && (
                                <span className="text-xs font-bold text-amber-700">{openAdjustments.length} 筆待處理</span>
                            )}
                        </div>
                        <div className="divide-y divide-gray-100 text-xs">
                            {adjustments.map((a) => {
                                const refund = a.amount < 0
                                return (
                                    <div key={a.id} className="px-4 py-2 space-y-1">
                                        <div className="flex items-start gap-2">
                                            <span
                                                className={`shrink-0 px-1.5 rounded font-bold ${
                                                    refund ? 'bg-emerald-100 text-emerald-800' : 'bg-red-100 text-red-700'
                                                }`}
                                            >
                                                {refund ? '退款' : '補繳'}
                                            </span>
                                            <span className="flex-1 min-w-0 text-gray-600">{a.reason}</span>
                                            <span className={`shrink-0 font-bold ${refund ? 'text-emerald-700' : 'text-red-600'}`}>
                                                {refund ? '−' : '+'}
                                                {formatPrice(Math.abs(a.amount))}
                                            </span>
                                        </div>
                                        <div className="flex items-center justify-end gap-2 text-[11px]">
                                            {a.status === 'CLOSED' ? (
                                                <span className="text-gray-400">✅ 已結清{a.closeNote ? `（${a.closeNote}）` : ''}</span>
                                            ) : refund ? (
                                                <>
                                                    <span className="text-amber-700">等待管理員退款</span>
                                                    <button
                                                        onClick={() => handleConfirmRefund(a)}
                                                        className="bg-emerald-600 text-white px-2 py-0.5 rounded font-bold"
                                                    >
                                                        已收到
                                                    </button>
                                                </>
                                            ) : (
                                                <span className="text-amber-700">待補繳，付款後由管理員確認</span>
                                            )}
                                        </div>
                                    </div>
                                )
                            })}
                        </div>
                        {checkout?.checkoutTotal != null && (
                            <div className="border-t px-4 py-2 text-xs text-gray-600 flex justify-between">
                                <span>
                                    結帳 {formatPrice(checkout.checkoutTotal)} {adjustmentTotal < 0 ? '−' : '+'} 調整{' '}
                                    {formatPrice(Math.abs(adjustmentTotal))}
                                </span>
                                <strong>實付 {formatPrice(checkout.checkoutTotal + adjustmentTotal)}</strong>
                            </div>
                        )}
                    </section>
                )}

                {/* 公布後：沒配到的卡（不計費） */}
                {missedGroups.length > 0 && (
                    <section className="bg-white rounded-xl shadow-sm border border-gray-100">
                        <button
                            onClick={() => setShowMissed((v) => !v)}
                            aria-expanded={showMissed}
                            className="w-full flex justify-between px-4 py-3 text-sm text-gray-500"
                        >
                            <span>
                                ❌ 沒配到的卡（{missedQty} 張，不計費）
                                {missedGroups.some((g) => qtyChanges.some((c) => c.skuId === g.skuId)) && (
                                    <span className="ml-1 text-amber-700">・有開出張數調整說明</span>
                                )}
                            </span>
                            <span>{showMissed ? '收合 ▲' : '展開 ▼'}</span>
                        </button>
                        {showMissed && (
                            <div className="divide-y border-t text-xs text-gray-500">
                                {missedGroups.map((g) => (
                                    <div key={g.skuId} className="px-4 py-1.5 space-y-1">
                                        <div className="flex justify-between gap-2">
                                            <span className="min-w-0 truncate">
                                                {g.name}（{g.rarity}）× {g.missed.length}
                                            </span>
                                            <span className="shrink-0">開出 {g.pulledQty ?? 0} 張</span>
                                        </div>
                                        <QtyChangeNotes changes={qtyChanges.filter((c) => c.skuId === g.skuId)} />
                                    </div>
                                ))}
                            </div>
                        )}
                    </section>
                )}

                <p className="text-[10px] text-gray-400 px-1">
                    {isArchived
                        ? '已結團，只能結帳。'
                        : isPreorder
                        ? '截單前可直接取消；截單後需申請退卡，由管理員核准。'
                        : phase === 'ADDON'
                          ? '已截單：加購的卡在配卡公布前可直接取消；預購的卡需申請退卡，由管理員核准。'
                          : '如需退卡請按「申請退卡」，管理員核准後生效；結帳後無法再退卡。'}
                    {' '}同一張卡有多個號碼牌時，會先處理排在最後面的號碼牌。
                </p>
            </div>

            {/* 底部（多項申請退卡中）：已選張數與送出 */}
            {multi && (
                <div className="fixed bottom-0 inset-x-0 bg-white border-t shadow-lg p-3">
                    <div className="max-w-md mx-auto flex items-center gap-3">
                        <span className="flex-1 text-sm text-gray-600">
                            已選 {multiQty} 張{multiItems > 0 && `（${multiItems} 項）`}
                        </span>
                        <button onClick={() => setMulti(null)} disabled={busy} className="text-xs text-gray-500 underline">
                            取消
                        </button>
                        <button
                            onClick={submitMulti}
                            disabled={busy || multiQty === 0}
                            className="bg-red-600 text-white px-5 py-2.5 rounded-lg font-bold text-sm disabled:opacity-40"
                        >
                            {busy ? '送出中...' : '申請退卡'}
                        </button>
                    </div>
                </div>
            )}

            {/* 底部：應付金額與結帳，隨時看得到 */}
            {bill.totalQty > 0 && !multi && (
                <div className="fixed bottom-0 inset-x-0 bg-white border-t shadow-lg p-3">
                    <div className="max-w-md mx-auto flex items-center gap-3">
                        <div className="flex-1 min-w-0">
                            {/* 補結帳時只顯示這次要付的剩卡金額 */}
                            <div className="text-[11px] text-gray-500">
                                {supplement
                                    ? `剩卡待補結帳・${payBill.totalQty} 張`
                                    : `${checkout ? '已結帳' : isPublished && isLocked ? '應付金額' : '預估金額'}・${bill.totalQty} 張`}
                                {(supplement ? payBill : bill).unpricedQty > 0 && `（${(supplement ? payBill : bill).unpricedQty} 張未定價）`}
                            </div>
                            <div className="text-xl font-black text-emerald-700">{formatPrice(supplement ? payBill.total : total)}</div>
                        </div>
                        {showCheckout && (
                            <button
                                onClick={handleCheckout}
                                disabled={!canCheckout || checkingOut}
                                title={checkoutBlocker || undefined}
                                className="bg-emerald-600 text-white px-5 py-2.5 rounded-lg font-bold text-sm hover:bg-emerald-700 disabled:opacity-40"
                            >
                                {checkingOut ? '結帳中...' : supplement ? '確認補結帳' : '確認結帳'}
                            </button>
                        )}
                    </div>
                    {showCheckout && checkoutBlocker && (
                        <p className="max-w-md mx-auto text-[10px] text-amber-700 mt-1">{checkoutBlocker}</p>
                    )}
                </div>
            )}
        </main>
    )
}
