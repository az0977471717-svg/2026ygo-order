import { useEffect, useState } from 'react'
import { formatPrice, type BillLine } from '@/lib/order/bill'
import { reminderMessage } from '@/lib/order/unpaid-reminder'
import { copyText } from '@/lib/core/clipboard'
import { ask, notify } from '@/app/_components/dialog'
import { useIsAdmin } from '@/app/admin/_components/use-role'
import { confirmTotalOf, leftoverNote } from '@/lib/order/payment-split'

// 定價頁「依玩家」分頁：每位玩家一行摘要（切到這個分頁才載入），點開才載入該玩家的單卡明細
// 已結帳的玩家收在下方折疊區，展開後一樣點玩家才看明細
// 上層改價後換 key 讓這裡的資料重設，下次切過來時重新載入
// 定版後（reminderBox 有值）：「複製提醒」產生貼到 LINE 群組的訊息（lib/order/unpaid-reminder）
// - 對象：還沒按結帳的人 + 已結帳但剩卡待補結帳的人；名單前面可取消勾選（已私下講好的）
// - 訊息只列暱稱，不放張數金額；定版前價格還會變、群友也還不能結帳，所以不提供
// 收款確認（/api/admin/boxes/[code]/payments）：系統不經手金流，只記錄店長／助手確認收到結帳金額
// - 已結帳的人分「待店長確認」與「已收款」；待確認的可單筆或勾選多位一次確認
// - 群友沒上系統、現場付款：未結帳的人可「代結帳並收款」（定版後、全部已定價才有）
// - 點開已收款的人看得到誰、何時確認；管理員可「取消收款」（按錯時用）
// - 補結帳的剩卡記成補收，在財務頁確認，不在這裡

type Player = {
    userId: string
    name: string
    checkedOutAt: string | null
    checkoutTotal: number | null
    paidConfirmedAt: string | null
    paidConfirmedByName: string | null
    supplementQty: number
    lockedTotal: number
    supplementTotal: number
    totalQty: number
    total: number
    unpricedQty: number
}

type PlayersData = { published: boolean; players: Player[] }

async function loadPlayers(code: string): Promise<PlayersData | null> {
    try {
        const res = await fetch(`/api/admin/boxes/${encodeURIComponent(code)}/player-bills`)
        const data = await res.json()
        return data.success ? { published: data.published, players: data.players } : null
    } catch (e) {
        console.error(e)
        return null
    }
}

async function loadPlayerLines(code: string, userId: string): Promise<BillLine[] | null> {
    try {
        const res = await fetch(`/api/admin/boxes/${encodeURIComponent(code)}/player-bills?user=${encodeURIComponent(userId)}`)
        const data = await res.json()
        return data.success ? data.lines : null
    } catch (e) {
        console.error(e)
        return null
    }
}

export default function PlayerBillsTab({
    code,
    active,
    reminderBox,
    pricesLocked,
}: {
    code: string
    active: boolean
    reminderBox: { boxCode: string; boxName: string } | null
    pricesLocked: boolean
}) {
    const admin = useIsAdmin()
    // 勾選要一次確認收款的人、送出中
    const [payPicked, setPayPicked] = useState<Set<string>>(() => new Set())
    const [paying, setPaying] = useState(false)
    // 取消勾選（不放進提醒訊息）的玩家
    const [excluded, setExcluded] = useState<Set<string>>(() => new Set())
    const [copied, setCopied] = useState(false)
    // undefined = 還沒載入；null = 載入失敗
    const [playerData, setPlayerData] = useState<PlayersData | null | undefined>(undefined)
    // 已展開的玩家，與已載入的明細（null = 載入失敗）
    const [expanded, setExpanded] = useState<Record<string, boolean>>({})
    const [playerLines, setPlayerLines] = useState<Record<string, BillLine[] | null>>({})
    const [showCheckedOut, setShowCheckedOut] = useState(false)

    // 第一次切到這個分頁才載入
    useEffect(() => {
        if (!active || playerData !== undefined) return
        let ignore = false
        loadPlayers(code).then((d) => {
            if (!ignore) setPlayerData(d)
        })
        return () => {
            ignore = true
        }
    }, [active, playerData, code])

    const togglePlayer = async (userId: string) => {
        const next = !expanded[userId]
        setExpanded((prev) => ({ ...prev, [userId]: next }))
        if (next && !(userId in playerLines)) {
            const lines = await loadPlayerLines(code, userId)
            setPlayerLines((prev) => ({ ...prev, [userId]: lines }))
        }
    }

    // 明細載入失敗時重試（不用重新整理整頁）
    const retryPlayer = async (userId: string) => {
        setPlayerLines((prev) => {
            const next = { ...prev }
            delete next[userId]
            return next
        })
        const lines = await loadPlayerLines(code, userId)
        setPlayerLines((prev) => ({ ...prev, [userId]: lines }))
    }

    if (!active) return null
    if (playerData === undefined) return <p className="text-xs text-gray-400 text-center py-6">載入玩家費用中...</p>
    if (playerData === null) {
        return (
            <div className="text-center py-6 space-y-2">
                <p className="text-xs text-red-500">玩家費用載入失敗</p>
                <button
                    type="button"
                    onClick={() => setPlayerData(undefined)}
                    className="text-xs bg-white border border-slate-300 px-3 py-1.5 rounded-lg font-bold text-slate-700"
                >
                    重新載入
                </button>
            </div>
        )
    }

    const { players, published } = playerData

    const postPayment = async (body: object, title: string) => {
        setPaying(true)
        try {
            const res = await fetch(`/api/admin/boxes/${encodeURIComponent(code)}/payments`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(body),
            })
            const data = await res.json()
            await notify(data.success ? data.message : data.error, { title: data.success ? title : `${title}失敗` })
            setPayPicked(new Set())
            setPlayerData(await loadPlayers(code))
        } catch (e) {
            console.error(e)
            await notify('請求失敗，請確認網路狀態', { title: `${title}失敗` })
        } finally {
            setPaying(false)
        }
    }
    const confirmPayment = async (list: Player[]) => {
        if (list.length === 0) return
        const sum = confirmTotalOf(list)
        // 有人結帳後又買了剩卡：說明這次只確認首次結帳的金額，剩卡在財務頁確認補收
        const notes = list.map((p) => leftoverNote(p, formatPrice)).filter((n): n is string => !!n)
        const leftoverText =
            notes.length === 0 ? '' : list.length === 1 ? `\n\n${notes[0]}。` : `\n\n其中 ${notes.length} 位結帳後買了現貨：確認收款只含首次結帳的金額，庫存為補收，在財務頁確認。`
        const who = list.length === 1 ? list[0].name : `${list.length} 位（${list.slice(0, 5).map((p) => p.name).join('、')}${list.length > 5 ? '…' : ''}）`
        if (!(await ask(`確認已收到 ${who} ${formatPrice(sum)}？${leftoverText}\n\n系統只記錄你確認收到，不經手金流。`, { title: '確認收款', confirmText: '確認收款' }))) return
        await postPayment({ action: 'confirm', userIds: list.map((p) => p.userId) }, '確認收款')
    }
    const proxyCheckout = async (p: Player) => {
        if (!(await ask(`替 ${p.name} 結帳（${formatPrice(p.total)}）並記為已收款？\n\n用在群友沒有自己按結帳、已經付款（例如現場付現）的情況。`, { title: '代結帳並收款', confirmText: '代結帳並收款' }))) return
        await postPayment({ action: 'checkout', userId: p.userId, expectedTotal: p.total }, '代結帳並收款')
    }
    const cancelPayment = async (p: Player) => {
        if (!(await ask(`取消 ${p.name} 的收款確認？\n\n會回到「待店長確認」，並寫進操作紀錄。`, { title: '取消收款', confirmText: '取消收款', danger: true }))) return
        await postPayment({ action: 'cancel', userId: p.userId }, '取消收款')
    }
    const grandTotal = players.reduce((sum, p) => sum + p.total, 0)
    const notCheckedOut = players.filter((p) => !p.checkedOutAt)
    const needsSupplement = players.filter((p) => p.checkedOutAt && p.supplementQty > 0)
    const fullyCheckedOut = players.filter((p) => p.checkedOutAt && p.supplementQty === 0)
    const awaitingPay = fullyCheckedOut.filter((p) => !p.paidConfirmedAt)
    const paidDone = fullyCheckedOut.filter((p) => p.paidConfirmedAt)
    const checkedOutCount = players.filter((p) => p.checkedOutAt).length
    const paidCount = players.filter((p) => p.paidConfirmedAt).length
    // 兩區的合計都只算首次結帳金額（確認收款涵蓋的部分），與展開後的「已收款 $X」一致
    const awaitingPayTotal = confirmTotalOf(awaitingPay)
    const paidDoneTotal = confirmTotalOf(paidDone)
    const allPayPicked = awaitingPay.length > 0 && awaitingPay.every((p) => payPicked.has(p.userId))
    const togglePay = (userId: string) =>
        setPayPicked((prev) => {
            const next = new Set(prev)
            if (next.has(userId)) next.delete(userId)
            else next.add(userId)
            return next
        })
    const lockedGrandTotal = players.reduce((sum, p) => sum + p.lockedTotal, 0)
    const pendingGrandTotal = grandTotal - lockedGrandTotal
    const notCheckedOutTotal = notCheckedOut.reduce((sum, p) => sum + p.total, 0)
    const supplementGrandTotal = needsSupplement.reduce((sum, p) => sum + p.supplementTotal, 0)
    const grandUnpriced = players.reduce((sum, p) => sum + p.unpricedQty, 0)

    // 要提醒結帳的人：還沒按結帳 + 剩卡待補結帳
    const needsReminder = (p: Player) => !p.checkedOutAt || p.supplementQty > 0
    const reminding = reminderBox ? players.filter(needsReminder) : []
    const picked = reminding.filter((p) => !excluded.has(p.userId))
    const toggleExcluded = (userId: string) =>
        setExcluded((prev) => {
            const next = new Set(prev)
            if (next.has(userId)) next.delete(userId)
            else next.add(userId)
            return next
        })
    const copyReminder = async () => {
        if (!reminderBox || picked.length === 0) return
        const msg = reminderMessage(
            reminderBox,
            {
                pending: picked.filter((p) => !p.checkedOutAt).map((p) => p.name),
                supplement: picked.filter((p) => p.checkedOutAt).map((p) => p.name),
            },
            `${window.location.origin}/orders`
        )
        if (await copyText(msg)) {
            setCopied(true)
            setTimeout(() => setCopied(false), 2000)
        } else {
            await notify(`無法自動複製，請手動選取下面的文字複製：\n\n${msg}`, { title: '複製失敗' })
        }
    }

    // 玩家一行摘要，點開才顯示（並載入）單卡明細；定版後要提醒的人前面有勾選框
    // payCheck：「待店長確認」區的列，前面是一次確認收款用的勾選框
    const playerRow = (p: Player, payCheck = false) => {
        const open = !!expanded[p.userId]
        const lines = playerLines[p.userId]
        const checkable = !!reminderBox && needsReminder(p)
        const canProxy = !p.checkedOutAt && published && pricesLocked && p.totalQty > 0 && p.unpricedQty === 0
        const canConfirm = !!p.checkedOutAt && !p.paidConfirmedAt
        return (
            <div key={p.userId}>
                <div className="flex items-center hover:bg-gray-50">
                {payCheck && (
                    <input
                        type="checkbox"
                        checked={payPicked.has(p.userId)}
                        onChange={() => togglePay(p.userId)}
                        disabled={paying}
                        aria-label={`確認收款 ${p.name}`}
                        className="ml-4 shrink-0"
                    />
                )}
                {checkable && (
                    <input
                        type="checkbox"
                        checked={!excluded.has(p.userId)}
                        onChange={() => toggleExcluded(p.userId)}
                        aria-label={`提醒 ${p.name}`}
                        className="ml-4 shrink-0"
                    />
                )}
                <button
                    onClick={() => togglePlayer(p.userId)}
                    aria-expanded={open}
                    className={`flex-1 min-w-0 flex items-center gap-2 py-3 pr-4 text-left ${checkable || payCheck ? 'pl-2' : 'pl-4'}`}
                >
                    <span className="text-gray-400 text-xs w-3">{open ? '▾' : '▸'}</span>
                    <span className="flex-1 min-w-0">
                        <span className="font-bold">{p.name}</span>
                        <span className="ml-2 text-xs text-gray-500">{p.totalQty} 張</span>
                        {p.checkedOutAt ? (
                            <span
                                className="ml-2 text-xs font-bold bg-emerald-100 text-emerald-800 px-1.5 py-0.5 rounded"
                                title={`結帳時間 ${new Date(p.checkedOutAt).toLocaleString()}`}
                            >
                                已結帳
                            </span>
                        ) : (
                            published && <span className="ml-2 text-xs bg-gray-100 text-gray-500 px-1.5 py-0.5 rounded">未結帳</span>
                        )}
                        {p.checkedOutAt &&
                            (p.paidConfirmedAt ? (
                                <span className="ml-1 inline-block whitespace-nowrap text-xs font-bold bg-emerald-600 text-white px-1.5 py-0.5 rounded">✓ 已收款</span>
                            ) : (
                                <span className="ml-1 inline-block whitespace-nowrap text-xs bg-sky-100 text-sky-800 px-1.5 py-0.5 rounded">待店長確認</span>
                            ))}
                        {p.supplementQty > 0 && (
                            <span className="ml-2 text-xs bg-amber-100 text-amber-800 px-1.5 py-0.5 rounded">現貨待補結帳 {p.supplementQty} 張</span>
                        )}
                        {p.unpricedQty > 0 && <span className="ml-2 text-[10px] text-amber-700">{p.unpricedQty} 張未定價</span>}
                        {p.checkedOutAt && p.supplementQty === 0 && leftoverNote(p, formatPrice) && (
                            <span className="block text-[11px] text-gray-500">{leftoverNote(p, formatPrice)}</span>
                        )}
                    </span>
                    <span className="text-right shrink-0">
                        <span className="block text-base font-black text-emerald-700">{formatPrice(p.total)}</span>
                        {p.supplementQty > 0 && (
                            <span className="block text-[11px] font-bold text-amber-700">待補 {formatPrice(p.supplementTotal)}</span>
                        )}
                    </span>
                </button>
                {(canProxy || canConfirm) && (
                    <button
                        onClick={() => (canConfirm ? confirmPayment([p]) : proxyCheckout(p))}
                        disabled={paying}
                        className="mr-3 shrink-0 text-xs border border-emerald-600 text-emerald-700 bg-white px-2 py-1 rounded-lg font-bold disabled:opacity-40"
                    >
                        {canConfirm ? '確認收款' : '代結帳並收款'}
                    </button>
                )}
                </div>
                {open && (
                    <div className="px-4 pb-3 pl-9 text-xs">
                        {p.paidConfirmedAt && (
                            <p className="pb-1.5 text-emerald-800">
                                ✓ 已收款 {formatPrice(p.checkoutTotal ?? 0)}・{p.paidConfirmedByName}・{new Date(p.paidConfirmedAt).toLocaleString()}
                                {admin && (
                                    <button onClick={() => cancelPayment(p)} disabled={paying} className="ml-2 underline text-gray-500 disabled:opacity-40">
                                        取消收款
                                    </button>
                                )}
                            </p>
                        )}
                        {lines === undefined ? (
                            <p className="text-gray-400 py-1">載入明細中...</p>
                        ) : lines === null ? (
                            <p className="text-red-500 py-1">
                                明細載入失敗。
                                <button type="button" onClick={() => retryPlayer(p.userId)} className="ml-1 underline font-bold">
                                    重試
                                </button>
                            </p>
                        ) : (
                            <div className="divide-y divide-gray-100 border-t border-gray-100">
                                {lines.map((l) => (
                                    <div key={`${l.skuId}:${l.unitPrice}`} className="flex items-center gap-2 py-1.5">
                                        <span className="flex-1 min-w-0 truncate">
                                            <span className="text-gray-400">{l.cardNumber}</span> {l.name}（{l.rarity}）
                                        </span>
                                        <span className="text-gray-500 shrink-0">
                                            {l.unitPrice === null ? '未定價' : formatPrice(l.unitPrice)} × {l.qty}
                                        </span>
                                        <span className="w-16 text-right font-bold shrink-0">{l.subtotal === null ? '—' : formatPrice(l.subtotal)}</span>
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>
                )}
            </div>
        )
    }

    return (
        <>
            <div className="bg-white p-4 rounded-xl shadow-sm space-y-1">
                <div className="flex items-baseline justify-between">
                    <span className="text-sm text-gray-600">
                        {players.length} 位玩家{published ? '（依配到的卡計算）' : '（配卡前預估）'}
                    </span>
                    <span className="text-xl font-black text-emerald-700">{formatPrice(grandTotal)}</span>
                </div>
                {published && (
                    <p className="text-xs text-gray-500">
                        已結帳鎖定 {formatPrice(lockedGrandTotal)}（完全結清 {fullyCheckedOut.length} / {players.length} 位）；待結帳{' '}
                        {formatPrice(pendingGrandTotal)}
                        {checkedOutCount > 0 && `。已結帳 ${checkedOutCount} 位，其中已收款 ${paidCount} 位、待店長確認 ${checkedOutCount - paidCount} 位`}
                    </p>
                )}
                {grandUnpriced > 0 && <p className="text-xs text-amber-700">還有 {grandUnpriced} 張卡未定價，未計入金額。</p>}
            </div>
            {reminding.length > 0 && (
                <div className="bg-amber-50 border border-amber-200 p-3 rounded-xl space-y-1.5">
                    <div className="flex items-center gap-2">
                        <span className="flex-1 min-w-0 text-xs text-amber-900">
                            <strong>📣 提醒結帳</strong>：還沒按結帳 {reminding.filter((p) => !p.checkedOutAt).length} 位
                            {reminding.some((p) => p.checkedOutAt) && `、現貨待補結帳 ${reminding.filter((p) => p.checkedOutAt).length} 位`}
                        </span>
                        <button
                            onClick={copyReminder}
                            disabled={picked.length === 0}
                            className="shrink-0 text-xs bg-amber-600 text-white px-2.5 py-1 rounded-lg font-bold disabled:opacity-40"
                        >
                            {copied ? '✓ 已複製' : `📋 複製提醒（${picked.length} 位）`}
                        </button>
                    </div>
                    <p className="text-[11px] text-amber-800">
                        貼到群組的訊息只列暱稱、不含張數金額。已經私下講好的人，在下方名單取消勾選就不會列進去。
                    </p>
                </div>
            )}
            {players.length === 0 ? (
                <p className="text-xs text-gray-400 text-center py-6">{published ? '沒有玩家配到卡。' : '目前沒有人訂購。'}</p>
            ) : (
                <>
                    {notCheckedOut.length > 0 && (
                        <div className="bg-white rounded-xl shadow-sm divide-y">
                            {published && (
                                <div className="px-4 py-2 text-xs font-bold text-slate-600">
                                    未結帳（{notCheckedOut.length} 位・{formatPrice(notCheckedOutTotal)}）
                                </div>
                            )}
                            {notCheckedOut.map((p) => playerRow(p))}
                        </div>
                    )}
                    {needsSupplement.length > 0 && (
                        <div className="bg-white rounded-xl shadow-sm border border-amber-200 divide-y">
                            <div className="px-4 py-2 text-xs font-bold text-amber-800 bg-amber-50 rounded-t-xl">
                                🛍️ 現貨待補結帳（{needsSupplement.length} 位・待補 {formatPrice(supplementGrandTotal)}）
                            </div>
                            {needsSupplement.map((p) => playerRow(p))}
                        </div>
                    )}
                    {awaitingPay.length > 0 && (
                        <div className="bg-white rounded-xl shadow-sm border border-sky-200 divide-y">
                            <div className="flex items-center gap-2 px-4 py-2 text-xs font-bold text-sky-900 bg-sky-50 rounded-t-xl">
                                <input
                                    type="checkbox"
                                    checked={allPayPicked}
                                    onChange={() => setPayPicked(allPayPicked ? new Set() : new Set(awaitingPay.map((p) => p.userId)))}
                                    disabled={paying}
                                    aria-label="全選待店長確認"
                                />
                                <span className="flex-1 min-w-0">
                                    💰 已結帳・待店長確認收款（{awaitingPay.length} 位・{formatPrice(awaitingPayTotal)}）
                                </span>
                                {payPicked.size > 0 && (
                                    <button
                                        onClick={() => confirmPayment(awaitingPay.filter((p) => payPicked.has(p.userId)))}
                                        disabled={paying}
                                        className="shrink-0 bg-emerald-600 text-white px-2.5 py-1 rounded-lg font-bold disabled:opacity-40"
                                    >
                                        確認收款（{payPicked.size} 位）
                                    </button>
                                )}
                            </div>
                            {awaitingPay.map((p) => playerRow(p, true))}
                        </div>
                    )}
                    {paidDone.length > 0 && (
                        <div className="bg-white rounded-xl shadow-sm divide-y">
                            <button
                                onClick={() => setShowCheckedOut((v) => !v)}
                                aria-expanded={showCheckedOut}
                                className="w-full flex items-center justify-between px-4 py-3 text-sm font-bold text-emerald-800"
                            >
                                <span>
                                    {showCheckedOut ? '▾' : '▸'} ✅ 已收款（{paidDone.length} 位・{formatPrice(paidDoneTotal)}）
                                </span>
                                <span className="text-xs font-normal text-gray-400">店長已確認</span>
                            </button>
                            {showCheckedOut && paidDone.map((p) => playerRow(p))}
                        </div>
                    )}
                </>
            )}
        </>
    )
}
