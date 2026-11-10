import { useEffect, useState } from 'react'
import { formatPrice, type BillLine } from '@/lib/order/bill'

// 定價頁「依玩家」分頁：每位玩家一行摘要（切到這個分頁才載入），點開才載入該玩家的單卡明細
// 已結帳的玩家收在下方折疊區，展開後一樣點玩家才看明細
// 上層改價後換 key 讓這裡的資料重設，下次切過來時重新載入

type Player = {
    userId: string
    name: string
    checkedOutAt: string | null
    supplementQty: number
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

export default function PlayerBillsTab({ code, active }: { code: string; active: boolean }) {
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

    if (!active) return null
    if (playerData === undefined) return <p className="text-xs text-gray-400 text-center py-6">載入玩家費用中...</p>
    if (playerData === null) return <p className="text-xs text-red-500 text-center py-6">玩家費用載入失敗，請重新整理。</p>

    const { players, published } = playerData
    const grandTotal = players.reduce((sum, p) => sum + p.total, 0)
    const checkedOut = players.filter((p) => p.checkedOutAt)
    const notCheckedOut = players.filter((p) => !p.checkedOutAt)
    const checkedOutTotal = checkedOut.reduce((sum, p) => sum + p.total, 0)
    const grandUnpriced = players.reduce((sum, p) => sum + p.unpricedQty, 0)

    // 玩家一行摘要，點開才顯示（並載入）單卡明細
    const playerRow = (p: Player) => {
        const open = !!expanded[p.userId]
        const lines = playerLines[p.userId]
        return (
            <div key={p.userId}>
                <button
                    onClick={() => togglePlayer(p.userId)}
                    aria-expanded={open}
                    className="w-full flex items-center gap-2 px-4 py-3 text-left hover:bg-gray-50"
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
                    <span className="text-base font-black text-emerald-700 shrink-0">{formatPrice(p.total)}</span>
                </button>
                {open && (
                    <div className="px-4 pb-3 pl-9 text-xs">
                        {lines === undefined ? (
                            <p className="text-gray-400 py-1">載入明細中...</p>
                        ) : lines === null ? (
                            <p className="text-red-500 py-1">明細載入失敗，請重新整理。</p>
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
                        已結帳 {checkedOut.length} / {players.length} 位・{formatPrice(checkedOutTotal)}；未結帳 {formatPrice(grandTotal - checkedOutTotal)}
                    </p>
                )}
                {grandUnpriced > 0 && <p className="text-xs text-amber-700">還有 {grandUnpriced} 張卡未定價，未計入金額。</p>}
            </div>
            {players.length === 0 ? (
                <p className="text-xs text-gray-400 text-center py-6">{published ? '沒有玩家配到卡。' : '目前沒有人訂購。'}</p>
            ) : (
                <>
                    {notCheckedOut.length > 0 && (
                        <div className="bg-white rounded-xl shadow-sm divide-y">
                            {published && (
                                <div className="px-4 py-2 text-xs font-bold text-slate-600">
                                    未結帳（{notCheckedOut.length} 位・{formatPrice(grandTotal - checkedOutTotal)}）
                                </div>
                            )}
                            {notCheckedOut.map(playerRow)}
                        </div>
                    )}
                    {checkedOut.length > 0 && (
                        <div className="bg-white rounded-xl shadow-sm divide-y">
                            <button
                                onClick={() => setShowCheckedOut((v) => !v)}
                                aria-expanded={showCheckedOut}
                                className="w-full flex items-center justify-between px-4 py-3 text-sm font-bold text-emerald-800"
                            >
                                <span>
                                    {showCheckedOut ? '▾' : '▸'} ✅ 已結帳（{checkedOut.length} 位・{formatPrice(checkedOutTotal)}）
                                </span>
                                <span className="text-xs font-normal text-gray-400">金額已鎖定</span>
                            </button>
                            {showCheckedOut && checkedOut.map(playerRow)}
                        </div>
                    )}
                </>
            )}
        </>
    )
}
