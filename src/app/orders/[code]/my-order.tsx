'use client'

import { CodeTag } from '@/app/_components/code-tag'
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useParams } from 'next/navigation'
import { getBoxPhase, getBoxStatusBadge, msUntilNextPhaseChange } from '@/lib/box/box-status'
import { loadMeResult, type Me } from '@/lib/core/me'
import { formatPrice } from '@/lib/order/bill'
import { formatReturnDeadline } from '@/lib/returns/return-deadline'
import { groupBySku, lockNotice, orderRules, pickLatest, returnReason, type OrderBox, type OrderTicket, type SkuGroup } from '@/lib/order/my-order-rules'
import MemberNotice from '../../member-notice'
import { ask, notify } from '../../_components/dialog'
import { ChevronLeftIcon, HomeIcon } from '../../_components/icons'
import type { PriceChange, QtyChange } from './change-notes'
import OrderLine, { type Panel } from './order-line'
import AdjustmentsSection, { type Adjustment, type Checkout } from './adjustments-section'
import CheckedOutSummary from './checked-out-summary'
import MissedSection from './missed-section'
import { CheckoutBar, MultiReturnBar } from './checkout-bar'
import ShopOrders from './shop-orders'
import { useRefreshOnReturn } from '@/app/_components/use-refresh-on-return'

// 我的訂單（單一卡盒）：明細與費用合併在同一張表，一張卡（同稀有度）一行
// 能不能取消、申請退卡、結帳的規則在 lib/order/my-order-rules（有單元測試），這裡負責載入、送出與組合畫面
// - 截單前：可直接取消
// - 截單後到公布配卡前（店長配卡中）：不能取消、申請退卡或下單；公布後配到的卡申請退卡，管理員核准後生效
// - 配卡公布後：配到的卡申請退卡；可結帳，結帳後金額鎖定，不能再退卡
//   結帳後又買剩卡：原本的結帳不變，新買的剩卡按「確認補結帳」另外記一筆補繳
// - 已結團（封存）：只能結帳，不能取消、申請或撤回退卡
// - 價格定版前顯示「預估」且不能結帳；結帳後若管理員改價，會出現退款，收到後按「已收到」
// 取消 / 退卡一次選張數；同一張卡有多個號碼牌時，先處理排在最後面的號碼牌
// 群友看到的一律叫「退卡」：可直接取消的標「立即生效」，要申請的標「需審核」
// 畫面區塊拆在同資料夾：order-line（每一行）、change-notes、adjustments-section、missed-section、checkout-bar

type LoadResult = {
    box: OrderBox | null
    // 沒有預購、只有群內現貨的盒子：只有盒名，畫面只放現貨訂單
    shopOnly?: { code: string; name: string; mode?: string } | null
    tickets: OrderTicket[]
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
                shopOnly: data.shopOnly ?? null,
                tickets: data.tickets ?? [],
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

export default function MyOrder() {
    const { code } = useParams<{ code: string }>()
    const [data, setData] = useState<LoadResult | null>(null)
    const [me, setMe] = useState<Me | null>(null)
    const [checkingOut, setCheckingOut] = useState(false)
    const [panel, setPanel] = useState<Panel | null>(null)
    // 多項一次申請退卡：品項 → 要退的張數（null = 沒有在選）
    const [multi, setMulti] = useState<Record<number, number> | null>(null)
    const [busy, setBusy] = useState(false)

    const reload = async () => setData(await loadOrder(code))

    useEffect(() => {
        let ignore = false
        Promise.all([loadOrder(code), loadMeResult()]).then(([result, meRes]) => {
            if (ignore) return
            setMe(meRes.ok ? meRes.user : null)
            setData(result)
            // 讀不到登入狀態時不要讓人以為沒權限，提示重新整理
            if (!meRes.ok) void notify('讀不到登入狀態（網路可能不穩），請重新整理頁面再試一次。', { title: '連線不穩' })
        })
        return () => {
            ignore = true
        }
    }, [code])

    // 切到背景一陣子再回來：重抓明細；可退的卡可能變了，關掉退卡面板與多項選擇（與跨截單點重載相同）
    useRefreshOnReturn(() => {
        loadOrder(code).then((d) => {
            // 回來那一下網路不穩：保留原本畫面，不換成錯誤
            if (!d.box) return
            setData(d)
            setPanel(null)
            setMulti(null)
        })
    })

    // 跨截單點自動重載，避免畫面還停留於可取消狀態
    const boxOpenAt = data?.box?.openAt ?? null
    const boxCloseAt = data?.box?.closeAt ?? null
    const boxStatus = data?.box?.status ?? null
    const boxAllocatedAt = data?.box?.allocatedAt ?? null
    useEffect(() => {
        if (!boxOpenAt || !boxCloseAt || !boxStatus) return
        const ms = msUntilNextPhaseChange([
            {
                status: boxStatus,
                openAt: boxOpenAt,
                closeAt: boxCloseAt,
                allocatedAt: boxAllocatedAt,
            },
        ])
        if (ms === null) return
        const timer = window.setTimeout(() => {
            loadOrder(code).then((d) => {
                setData(d)
                // 截單 / 公布後可退的卡可能變了：關掉退卡面板與多項選擇，避免用舊的張數送出
                setPanel(null)
                setMulti(null)
            })
        }, ms + 500)
        return () => window.clearTimeout(timer)
    }, [code, boxOpenAt, boxCloseAt, boxStatus, boxAllocatedAt])

    if (!data) return <div className="p-8 text-center text-gray-500">載入訂單中...</div>

    const { box, tickets, checkout, adjustments, qtyChanges, priceChanges, error } = data
    if (!error && data.shopOnly) {
        return (
            <main className="min-h-screen bg-gray-100 pb-8 text-gray-800">
                <header className="bg-white border-b border-gray-200 sticky top-0 z-10 typing-static">
                    <div className="max-w-md mx-auto px-4 pt-3 pb-3">
                        <div className="flex items-center justify-between gap-2 text-xs font-bold">
                            <Link href="/orders" className="flex items-center gap-1 text-gray-600 hover:text-gray-800 py-1.5 pr-2">
                                <ChevronLeftIcon size={16} />
                                我的訂單
                            </Link>
                            <Link href="/" className="flex items-center gap-1 text-gray-600 hover:text-gray-800 py-1.5 pl-2">
                                <HomeIcon size={16} />
                                大廳
                            </Link>
                        </div>
                        <h1 className="text-lg font-black leading-snug scroll-line">{data.shopOnly.name}</h1>
                        {data.shopOnly.mode !== 'ITEM' && (
                            <p className="text-xs text-gray-600 mt-0.5 scroll-line">
                                <CodeTag code={data.shopOnly.code} />
                            </p>
                        )}
                    </div>
                </header>
                <div className="max-w-md mx-auto p-4 space-y-4">
                    {me?.status !== 'APPROVED' && <MemberNotice me={me} />}
                    <ShopOrders code={data.shopOnly.code} approved={me?.status === 'APPROVED'} />
                </div>
            </main>
        )
    }
    if (error || !box) {
        return (
            <div className="p-8 text-center space-y-4">
                <p className="text-gray-500">{error || '找不到此卡盒'}</p>
                <Link href="/orders" className="text-emerald-600 underline text-sm">
                    回到我的訂單
                </Link>
            </div>
        )
    }

    const approved = me?.status === 'APPROVED'
    const phase = getBoxPhase(box)
    const rules = orderRules({ box, tickets, approved, checkedOut: !!checkout })
    const { isPreorder, isPublished, isAllocating, isArchived, isLocked, returnDeadline, returnClosed, canCancel, canReturn, bill, payBill, supplement, pendingReturnCount } = rules
    // 已結帳、沒有剩卡待補結帳：底部不放固定列（沒有按鈕可按），改在頁面裡放已結帳小結
    const checkedOutOnly = !!checkout && !supplement

    // 下單入口：預購期間才顯示；現貨的入口在下方「現貨訂單」（群內現貨開放中才有）
    const orderMoreLabel = phase === 'OPEN' ? '預購' : null

    const handleConfirmRefund = async (a: Adjustment) => {
        if (busy) return
        if (!(await ask(`確定已收到退款 ${formatPrice(-a.amount)}？`, { confirmText: '已收到' }))) return
        setBusy(true)
        try {
            const res = await fetch(`/api/adjustments/${a.id}/confirm`, { method: 'POST' })
            const result = await res.json()
            if (!result.success) {
                await notify('確認失敗: ' + result.error, { title: '操作失敗' })
                return
            }
            await reload()
            await notify('已確認收到退款。', { title: '確認完成' })
        } catch (e) {
            console.error(e)
            await notify('請求失敗，請確認網路狀態', { title: '操作失敗' })
        } finally {
            setBusy(false)
        }
    }

    // 一次取消多張號碼牌（同一筆交易：全部成功或全部不動，避免弱網只取消一半）
    const sendBatchCancel = async (ticketIds: number[]) => {
        setBusy(true)
        try {
            const res = await fetch(`/api/box/${encodeURIComponent(code)}/cancel-tickets`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ ticketIds }),
            })
            const result = await res.json()
            if (!result.success) await notify(`退卡失敗: ${result.error}`, { title: '操作失敗' })
        } catch (e) {
            console.error(e)
            await notify('退卡請求失敗，請確認網路狀態', { title: '操作失敗' })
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
            const result = await res.json()
            if (!result.success) await notify(`${verb}失敗: ${result.error}`, { title: '操作失敗' })
            else setMulti(null)
        } catch (e) {
            console.error(e)
            await notify(`${verb}請求失敗，請確認網路狀態`, { title: '操作失敗' })
        } finally {
            setPanel(null)
            await reload()
            setBusy(false)
        }
    }

    const groups = groupBySku(tickets)

    const submitMulti = async () => {
        if (!multi) return
        const picked = groups.map((g) => ({ g, qty: multi[g.skuId] ?? 0 })).filter((x) => x.qty > 0)
        const ids = picked.flatMap((x) => pickLatest(x.g.tickets, canReturn, x.qty).map((t) => t.id))
        if (ids.length === 0) {
            if (picked.length > 0) {
                setMulti(null)
                await notify('選的卡已經不能退卡（訂單狀態剛剛有變動），請看一下最新的明細。', { title: '申請退卡' })
            }
            return
        }
        const lines = picked.map((x) => `・${x.g.name} (${x.g.rarity}) × ${x.qty}`).join('\n')
        const promote = isPublished ? '\n退回的卡會遞補給排在後面的其他群友。' : ''
        const ok = await ask(`確定申請退回以下 ${ids.length} 張？\n${lines}\n\n店長核准後才會生效。${promote}`, {
            title: '申請退卡',
            confirmText: '申請退卡',
            danger: true,
        })
        if (!ok) return
        await sendReturnRequests(ids, false)
    }

    const withdrawAll = async () => {
        const list = tickets.filter((t) => t.returnRequestedAt)
        if (!(await ask(`確定撤回全部 ${list.length} 張的退卡申請？`, { confirmText: '撤回申請' }))) return
        await sendReturnRequests(
            list.map((t) => t.id),
            true
        )
    }

    const submitPanel = async (g: SkuGroup) => {
        if (!panel) return
        // 張數以實際挑到的為準（可退張數剛好變少時不會寫錯）
        const labelOf = (n: number) => `「${g.name} (${g.rarity})」${n} 張`
        if (panel.mode === 'cancel') {
            const list = pickLatest(g.tickets, canCancel, panel.qty)
        if (list.length === 0) {
            setPanel(null)
            await notify('這項已經不能退卡（訂單狀態剛剛有變動），請看一下最新的明細。', { title: '退卡' })
            return
        }
            const ok = await ask(`確定退卡${labelOf(list.length)}？\n立即生效，會先退排在最後面的號碼牌；之後重新登記會排到最後面。`, {
                title: '退卡',
                confirmText: '退卡',
                danger: true,
            })
            if (!ok) return
            await sendBatchCancel(list.map((t) => t.id))
        } else {
            const list = pickLatest(g.tickets, canReturn, panel.qty)
        if (list.length === 0) {
            setPanel(null)
            await notify('這項已經不能退卡（訂單狀態剛剛有變動），請看一下最新的明細。', { title: '退卡' })
            return
        }
            const promote = isPublished ? '，退回的卡會遞補給排在後面的其他群友' : ''
            const ok = await ask(`確定申請退卡${labelOf(list.length)}？\n需要店長審核，核准後才會生效${promote}。`, {
                title: '申請退卡',
                confirmText: '申請退卡',
                danger: true,
            })
            if (!ok) return
            await sendReturnRequests(
                list.map((t) => t.id),
                false
            )
        }
    }

    const withdrawReturns = async (g: SkuGroup) => {
        const list = g.tickets.filter((t) => t.returnRequestedAt)
        if (!(await ask(`確定撤回「${g.name} (${g.rarity})」${list.length} 張的退卡申請？`, { confirmText: '撤回申請' }))) return
        await sendReturnRequests(
            list.map((t) => t.id),
            true
        )
    }

    const handleCheckout = async () => {
        const message = supplement
            ? `這只是跟店長確認金額，不會透過 LINE Pay 或任何方式線上扣款；付款後由店長確認收款。\n\n${payBill.totalQty} 張現貨，共 ${formatPrice(payBill.total)}\n原本的結帳金額不變，這筆會另外記成補繳。確定嗎？`
            : `這只是跟店長確認金額，不會透過 LINE Pay 或任何方式線上扣款；付款後由店長確認收款。\n\n${payBill.totalQty} 張卡，共 ${formatPrice(payBill.total)}\n確認後金額不再變動，也不能再申請退卡。確定嗎？`
        const ok = await ask(message, {
            title: supplement ? '確認補結帳金額' : '確認金額結帳',
            confirmText: supplement ? '確認補結帳金額' : '確認金額結帳',
        })
        if (!ok) return
        setCheckingOut(true)
        try {
            const res = await fetch(`/api/box/${encodeURIComponent(code)}/checkout`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ expectedTotal: payBill.total }),
            })
            const result = await res.json()
            if (result.success) await notify(result.message, { title: '結帳完成' })
            else await notify('結帳失敗: ' + result.error, { title: '操作失敗' })
            // 成功或價格變動都重新載入，讓畫面顯示最新金額
            await reload()
        } catch (e) {
            console.error(e)
            await notify('結帳請求失敗，請確認網路狀態', { title: '操作失敗' })
        } finally {
            setCheckingOut(false)
        }
    }

    const badge = getBoxStatusBadge(box)
    // 計費的卡：公布前是全部，公布後是配到的；沒配到的另外收在下方
    const billedGroups = groups
        .map((g) => ({ ...g, billed: isPublished ? g.tickets.filter((t) => t.isAllocated) : g.tickets }))
        .filter((g) => g.billed.length > 0)
    const missedGroups = isPublished
        ? groups.map((g) => ({ ...g, missed: g.tickets.filter((t) => !t.isAllocated) })).filter((g) => g.missed.length > 0)
        : []
    const missedQty = missedGroups.reduce((sum, g) => sum + g.missed.length, 0)
    // 可以申請退卡的品項數；多項一次申請時選了幾張、幾項
    const returnableGroupCount = billedGroups.filter((g) => g.tickets.some(canReturn)).length
    const hasPostLockLeftover =
        isLocked && billedGroups.some((g) => g.billed.some((t) => new Date(t.createdAt) >= new Date(box.pricesLockedAt!)))
    const hasReturnableOrPending = billedGroups.some((g) => g.billed.some((t) => canReturn(t) || !!t.returnRequestedAt))
    const notice = lockNotice({
        locked: isLocked,
        isPublished,
        approved,
        checkedOut: !!checkout,
        isArchived,
        totalQty: bill.totalQty,
        returnClosed,
        hasReturnableOrPending,
    })
    const multiQty = multi ? Object.values(multi).reduce((sum, n) => sum + n, 0) : 0
    const multiItems = multi ? Object.values(multi).filter((n) => n > 0).length : 0

    return (
        <main className={`min-h-screen bg-gray-100 ${checkedOutOnly ? 'pb-8' : 'pb-32'} text-gray-800`}>
            {/* 跟大廳、卡盒頁同樣的淺色頁首 */}
            <header className="bg-white border-b border-gray-200 sticky top-0 z-10 typing-static">
                <div className="max-w-md mx-auto px-4 pt-3 pb-3">
                    <div className="flex items-center justify-between gap-2 text-xs font-bold">
                        <Link href="/orders" className="flex items-center gap-1 text-gray-600 hover:text-gray-800 py-1.5 pr-2">
                            <ChevronLeftIcon size={16} />
                            我的訂單
                        </Link>
                        <Link href="/" className="flex items-center gap-1 text-gray-600 hover:text-gray-800 py-1.5 pl-2">
                            <HomeIcon size={16} />
                            大廳
                        </Link>
                    </div>
                    <h1 className="text-lg font-black leading-snug scroll-line">{box.name}</h1>
                    <p className="flex flex-wrap items-center gap-1.5 text-xs text-gray-600 mt-0.5 scroll-line">
                        {!box.itemMode && <CodeTag code={box.code} />}
                        截單{' '}
                        {new Date(box.closeAt).toLocaleString('zh-TW', {
                            hour12: false,
                            month: '2-digit',
                            day: '2-digit',
                            hour: '2-digit',
                            minute: '2-digit',
                        })}
                    </p>
                </div>
            </header>

            <div className="max-w-md mx-auto p-4 space-y-4">
                <div className="flex items-center justify-between gap-2">
                    <span className={`${badge.className} text-xs font-semibold px-2.5 py-0.5 rounded`}>{badge.label}</span>
                    {approved && orderMoreLabel && (
                        <Link href={`/box/${encodeURIComponent(box.code)}`} className="text-xs text-emerald-700 underline">
                            ＋ {tickets.length > 0 && phase !== 'LEFTOVER' ? '繼續' : '前往'}
                            {orderMoreLabel}
                        </Link>
                    )}
                </div>
                {!approved && <MemberNotice me={me} />}

                {isArchived && (
                    <div className="bg-gray-100 border border-gray-300 text-gray-700 text-sm p-3 rounded-lg">
                        這盒的預購已結束。
                        {payBill.totalQty === 0 ? '' : `還沒結帳的話請按下方「${supplement ? '確認補結帳金額' : '確認金額結帳'}」，`}
                        除結帳外已無法修改，如有問題請聯絡店長。
                    </div>
                )}
                {/* 已截單、還沒公布配卡：店長配卡中，訂單固定 */}
                {isAllocating && tickets.length > 0 && (
                    <div className="bg-amber-50 border border-amber-200 text-amber-900 text-sm p-3 rounded-xl">
                        <strong>⏳ 店長開盒配卡中，完成後會在群組通知</strong>
                        <br />
                        配卡期間訂單暫時鎖定不動；等公布配卡後，配到的卡在價格定版當天 23:59 前都能申請退卡，有急事隨時在群組找店長。
                    </div>
                )}
                {isPublished && tickets.length > 0 && (
                    <div className="washi-safe border rounded-xl p-3 text-sm">
                        配卡結果已公布：訂購 {tickets.length} 張，配到 <strong className="text-emerald-700">{tickets.length - missedQty}</strong> 張
                        {missedQty > 0 && (
                            <span className="text-gray-600">
                                ，另 <strong>{missedQty}</strong> 張這次沒開夠、未配到（不計費）
                            </span>
                        )}
                    </div>
                )}

                {/* 退卡申請期限：定版後、還沒結帳時提醒（期限是定版當天 23:59；純定版後剩卡則說明無反悔期；規則見 lockNotice） */}
                {notice && returnDeadline && (
                    <div
                        className={`text-sm p-3 rounded-lg border ${notice === 'returnable' || (notice === 'early' && !returnClosed) ? 'bg-amber-50 border-amber-200 text-amber-900' : 'bg-gray-100 border-gray-300 text-gray-700'}`}
                    >
                        {notice === 'early'
                            ? returnClosed
                                ? `價格已定版，店長公布配卡後就能結帳。已過退卡申請期限（${formatReturnDeadline(returnDeadline)}），如需退卡請聯絡店長。`
                                : `價格已定版，店長公布配卡後就能結帳。退卡申請期限是 ${formatReturnDeadline(returnDeadline)}，過了期限就不能自己申請。`
                            : notice === 'closed'
                              ? `價格已於 ${new Date(box.pricesLockedAt!).toLocaleDateString()} 定版，請盡快結帳。已過退卡申請期限（${formatReturnDeadline(returnDeadline)}），如需退卡請聯絡店長。`
                              : notice === 'returnable'
                                ? `價格已定版。覺得價格太高要退卡，請在 ${formatReturnDeadline(returnDeadline)} 前申請，過了期限就不能自己申請。${hasPostLockLeftover ? '（定版後購買的現貨不開放線上申請退卡）' : ''}`
                                : '價格已定版，請確認下方金額並結帳；定版後購買的現貨不開放線上申請退卡，如有問題請聯絡店長。'}
                    </div>
                )}

                {/* 明細與費用 */}
                <section className="bg-white rounded-xl shadow-sm border border-gray-100">
                    <div className="flex items-baseline justify-between px-4 pt-4 pb-2">
                        <h3 className="font-bold text-gray-700">
                            🧾 {isPublished ? '配到的卡' : '訂購明細'}
                            {checkout &&
                                (checkout.paidConfirmedAt ? (
                                    <span className="ml-2 text-xs font-bold bg-emerald-100 text-emerald-800 px-2 py-0.5 rounded">✅ 店長已確認收款</span>
                                ) : (
                                    <span className="ml-2 text-xs font-bold bg-sky-100 text-sky-800 px-2 py-0.5 rounded">已結帳・待店長確認</span>
                                ))}
                        </h3>
                        <span className="text-[10px] text-gray-400">
                            <span className="bg-blue-50 text-blue-700 px-1 rounded">#預購</span>{' '}
                            <span className="bg-yellow-100 text-yellow-800 px-1 rounded">#現貨</span>
                        </span>
                    </div>
                    {/* 多項一次申請退卡、全部撤回 */}
                    {!multi && (returnableGroupCount >= 2 || (pendingReturnCount > 0 && !isArchived)) && (
                        <div className="px-4 pb-2 flex flex-wrap justify-end gap-2 text-xs">
                            {pendingReturnCount > 0 && !isArchived && (
                                <button onClick={withdrawAll} disabled={busy} className="min-h-9 text-gray-600 border border-gray-300 bg-white px-3 py-1.5 rounded-lg font-bold">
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
                                    className="min-h-9 text-red-600 border border-red-200 bg-white px-3 py-1.5 rounded-lg font-bold"
                                >
                                    申請退卡（多項）
                                </button>
                            )}
                        </div>
                    )}
                    {multi && (
                        <p className="mx-4 mb-2 text-[11px] text-red-700 bg-red-50 rounded-lg px-2 py-1.5">
                            選擇每一項要退的張數，選好後按下方「申請退卡」一次送出。同一張卡有多個號碼牌時，會先退排在最後面的號碼牌。
                            {returnReason('return', { isPreorder, isPublished })}
                        </p>
                    )}

                    {billedGroups.length === 0 ? (
                        <div className="px-4 pb-4 text-xs text-gray-400 space-y-2">
                            <p>{isPublished ? '這個卡盒沒有配到的卡。' : '這個卡盒目前沒有訂購的卡。'}</p>
                        </div>
                    ) : (
                        <div className="divide-y divide-gray-100">
                            {billedGroups.map((g) => (
                                <OrderLine
                                    key={g.skuId}
                                    group={g}
                                    billed={g.billed}
                                    box={box}
                                    checkedOut={!!checkout}
                                    qtyChanges={qtyChanges.filter((c) => c.skuId === g.skuId)}
                                    priceChanges={priceChanges.filter((c) => c.skuId === g.skuId)}
                                    cancellable={g.tickets.filter(canCancel).length}
                                    returnable={g.tickets.filter(canReturn).length}
                                    pending={g.tickets.filter((t) => t.returnRequestedAt).length}
                                    panel={panel?.skuId === g.skuId ? panel : null}
                                    multiQty={multi ? (multi[g.skuId] ?? 0) : null}
                                    isArchived={isArchived}
                                    busy={busy}
                                    reasonOf={(mode) => returnReason(mode, { isPreorder, isPublished })}
                                    onOpenPanel={(mode) => setPanel({ skuId: g.skuId, mode, qty: 1 })}
                                    onPanelChange={setPanel}
                                    onPanelSubmit={() => submitPanel(g)}
                                    onWithdraw={() => withdrawReturns(g)}
                                    onMultiQty={(qty) => setMulti({ ...multi, [g.skuId]: qty })}
                                />
                            ))}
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
                                    <span className="text-xl font-black text-emerald-700">{formatPrice(bill.total)}</span>
                                )}
                            </div>
                            <p className="text-[10px] text-gray-400">
                                {checkout
                                    ? `已於 ${new Date(checkout.checkedOutAt).toLocaleString()} 結帳，金額已確定；之後若降價會另外退款。` +
                                      (supplement ? `其中 ${payBill.totalQty} 張是結帳後買的現貨，請按下方「確認補結帳」。` : '')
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

                {checkedOutOnly && <CheckedOutSummary checkoutTotal={checkout?.checkoutTotal ?? bill.total} paidConfirmedAt={checkout?.paidConfirmedAt ?? null} adjustments={adjustments} />}
                <AdjustmentsSection adjustments={adjustments} checkout={checkout} busy={busy} onConfirmRefund={handleConfirmRefund} />
                <MissedSection groups={missedGroups} qtyChanges={qtyChanges} />
                <ShopOrders code={box.code} approved={approved} />

                <p className="text-[10px] text-gray-400 px-1">
                    {isArchived
                        ? '預購已結束，只能結帳。'
                        : isPreorder
                          ? '截單前退卡立即生效；截單後預購的卡退卡需店長審核。'
                          : isAllocating
                            ? '已截單：店長配卡中，公布配卡後配到的卡才能申請退卡（需店長審核）。'
                            : '退卡需店長審核，核准後生效；退卡申請期限為價格定版當天 23:59（定版後買的現貨不開放線上退卡），結帳後無法再退卡。'}{' '}
                    同一張卡有多個號碼牌時，會先處理排在最後面的號碼牌。
                </p>
            </div>

            {multi && (
                <MultiReturnBar qty={multiQty} items={multiItems} busy={busy} onCancel={() => setMulti(null)} onSubmit={submitMulti} />
            )}
            {bill.totalQty > 0 && !multi && !checkedOutOnly && (
                <CheckoutBar
                    bill={bill}
                    payBill={payBill}
                    supplement={supplement}
                    checkedOut={!!checkout}
                    isPublished={isPublished}
                    isLocked={isLocked}
                    showCheckout={rules.showCheckout}
                    canCheckout={rules.canCheckout}
                    checkoutBlocker={rules.checkoutBlocker}
                    checkingOut={checkingOut}
                    onCheckout={handleCheckout}
                />
            )}
        </main>
    )
}
