import { useEffect, useState } from 'react'
import { formatPrice, type BillLine } from '@/lib/order/bill'
import { reminderMessage } from '@/lib/order/unpaid-reminder'
import { copyText } from '@/lib/core/clipboard'
import { notify } from '@/app/_components/dialog'

// 定價頁「依玩家」分頁：每位玩家一行摘要（切到這個分頁才載入），點開才載入該玩家的單卡明細
// 已結帳的玩家收在下方折疊區，展開後一樣點玩家才看明細
// 上層改價後換 key 讓這裡的資料重設，下次切過來時重新載入
// 定版後（reminderBox 有值）：「複製提醒」產生貼到 LINE 群組的訊息（lib/order/unpaid-reminder）
// - 對象：還沒按結帳的人 + 已結帳但剩卡待補結帳的人；名單前面可取消勾選（已私下講好的）
// - 訊息只列暱稱，不放張數金額；定版前價格還會變、群友也還不能結帳，所以不提供

type Player = {
    userId: string
    name: string
    checkedOutAt: string | null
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
}: {
    code: string
    active: boolean
    reminderBox: { boxCode: string; boxName: string } | null
}) {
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
    const grandTotal = players.reduce((sum, p) => sum + p.total, 0)
    const notCheckedOut = players.filter((p) => !p.checkedOutAt)
    const needsSupplement = players.filter((p) => p.checkedOutAt && p.supplementQty > 0)
    const fullyCheckedOut = players.filter((p) => p.checkedOutAt && p.supplementQty === 0)
    const lockedGrandTotal = players.reduce((sum, p) => sum + p.lockedTotal, 0)
    const pendingGrandTotal = grandTotal - lockedGrandTotal
    const notCheckedOutTotal = notCheckedOut.reduce((sum, p) => sum + p.total, 0)
    const supplementGrandTotal = needsSupplement.reduce((sum, p) => sum + p.supplementTotal, 0)
    const fullyCheckedOutTotal = fullyCheckedOut.reduce((sum, p) => sum + p.total, 0)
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
    const playerRow = (p: Player) => {
        const open = !!expanded[p.userId]
        const lines = playerLines[p.userId]
        const checkable = !!reminderBox && needsReminder(p)
        return (
            <div key={p.userId}>
                <div className="flex items-center hover:bg-gray-50">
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
                    className={`flex-1 min-w-0 flex items-center gap-2 py-3 pr-4 text-left ${checkable ? 'pl-2' : 'pl-4'}`}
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
                        {p.supplementQty > 0 && (
                            <span className="ml-2 text-xs bg-amber-100 text-amber-800 px-1.5 py-0.5 rounded">剩卡待補結帳 {p.supplementQty} 張</span>
                        )}
                        {p.unpricedQty > 0 && <span className="ml-2 text-[10px] text-amber-700">{p.unpricedQty} 張未定價</span>}
                    </span>
                    <span className="text-right shrink-0">
                        <span className="block text-base font-black text-emerald-700">{formatPrice(p.total)}</span>
                        {p.supplementQty > 0 && (
                            <span className="block text-[11px] font-bold text-amber-700">待補 {formatPrice(p.supplementTotal)}</span>
                        )}
                    </span>
                </button>
                </div>
                {open && (
                    <div className="px-4 pb-3 pl-9 text-xs">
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
                    </p>
                )}
                {grandUnpriced > 0 && <p className="text-xs text-amber-700">還有 {grandUnpriced} 張卡未定價，未計入金額。</p>}
            </div>
            {reminding.length > 0 && (
                <div className="bg-amber-50 border border-amber-200 p-3 rounded-xl space-y-1.5">
                    <div className="flex items-center gap-2">
                        <span className="flex-1 min-w-0 text-xs text-amber-900">
                            <strong>📣 提醒結帳</strong>：還沒按結帳 {reminding.filter((p) => !p.checkedOutAt).length} 位
                            {reminding.some((p) => p.checkedOutAt) && `、剩卡待補結帳 ${reminding.filter((p) => p.checkedOutAt).length} 位`}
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
                            {notCheckedOut.map(playerRow)}
                        </div>
                    )}
                    {needsSupplement.length > 0 && (
                        <div className="bg-white rounded-xl shadow-sm border border-amber-200 divide-y">
                            <div className="px-4 py-2 text-xs font-bold text-amber-800 bg-amber-50 rounded-t-xl">
                                🛍️ 剩卡待補結帳（{needsSupplement.length} 位・待補 {formatPrice(supplementGrandTotal)}）
                            </div>
                            {needsSupplement.map(playerRow)}
                        </div>
                    )}
                    {fullyCheckedOut.length > 0 && (
                        <div className="bg-white rounded-xl shadow-sm divide-y">
                            <button
                                onClick={() => setShowCheckedOut((v) => !v)}
                                aria-expanded={showCheckedOut}
                                className="w-full flex items-center justify-between px-4 py-3 text-sm font-bold text-emerald-800"
                            >
                                <span>
                                    {showCheckedOut ? '▾' : '▸'} ✅ 已結帳（{fullyCheckedOut.length} 位・{formatPrice(fullyCheckedOutTotal)}）
                                </span>
                                <span className="text-xs font-normal text-gray-400">金額已鎖定</span>
                            </button>
                            {showCheckedOut && fullyCheckedOut.map(playerRow)}
                        </div>
                    )}
                </>
            )}
        </>
    )
}
