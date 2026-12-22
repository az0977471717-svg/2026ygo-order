'use client'

import { useState } from 'react'
import { cardNameMatches } from '@/lib/box/display-name'
import { ask, notify } from '@/app/_components/dialog'

// 退卡申請頁的「代為退卡」：群友沒有自己申請（例如過了退卡申請期限，在 LINE 上告知、管理員同意）時，管理員替他退
// - 選群友 → 選每個品項要退的張數（先退排在最後面的號碼牌）→ 選遞補或不遞補 → 填原因
// - 遞補：與核准退卡相同，補給下一位排隊的號碼牌，沒人排隊則成為剩卡
// - 不遞補：直接成為剩卡（群內剩卡加購、露天導出），排隊的人維持排隊
// - 已結帳的群友不能代退（要退請改開退款）；有審核中申請的卡請在上方直接審核
// 規則在 /api/admin/boxes/[code]/proxy-return（lib/returns/return-review adminReturn）

type User = { id: string; name: string; lineName?: string }
type Ticket = {
    id: number
    skuId: number
    ticketNo: number
    isAllocated: boolean
    cardNumber: string
    name: string
    nameJp: string
    rarity: string
    label: string
}
type Row = { skuId: number; cardNumber: string; name: string; nameJp: string; rarity: string; label: string; tickets: Ticket[] }
type PlayerTickets = { checkedOut: boolean; pendingCount: number; rows: Row[] }

function toRows(tickets: Ticket[]): Row[] {
    const map = new Map<number, Row>()
    for (const t of tickets) {
        const row = map.get(t.skuId) ?? {
            skuId: t.skuId,
            cardNumber: t.cardNumber,
            name: t.name,
            nameJp: t.nameJp,
            rarity: t.rarity,
            label: t.label,
            tickets: [],
        }
        row.tickets.push(t)
        map.set(t.skuId, row)
    }
    return [...map.values()].sort((a, b) => a.label.localeCompare(b.label, 'ja', { numeric: true }))
}

// 同一品項先退排在最後面的號碼牌（與群友自己退卡相同）
const latest = (tickets: Ticket[], qty: number) => [...tickets].sort((a, b) => b.ticketNo - a.ticketNo || b.id - a.id).slice(0, qty)

export default function ProxyReturn({
    code,
    published,
    leftoverClosed,
    onDone,
}: {
    code: string
    published: boolean // 已公布配卡：才有遞補 / 庫存的選擇
    leftoverClosed: boolean // 群內現貨加購已關閉：轉成的庫存只會出現在露天導出
    onDone: () => void
}) {
    const [open, setOpen] = useState(false)
    const [users, setUsers] = useState<User[] | null>(null)
    const [usersError, setUsersError] = useState('')
    const [userQuery, setUserQuery] = useState('')
    const [user, setUser] = useState<User | null>(null)
    const [player, setPlayer] = useState<PlayerTickets | null>(null)
    // 載入這位群友的卡失敗（不然畫面一直停在「載入中」）
    const [playerError, setPlayerError] = useState('')
    const [cardQuery, setCardQuery] = useState('')
    const [qty, setQty] = useState<Record<number, number>>({})
    const [backfill, setBackfill] = useState(true)
    const [reason, setReason] = useState('')
    const [busy, setBusy] = useState(false)

    const loadUsers = async () => {
        setUsersError('')
        try {
            const u = await fetch('/api/admin/users').then((r) => r.json())
            if (!u.success) {
                setUsersError(u.error || '載入群友名單失敗')
                return
            }
            setUsers(
                u.users
                    .filter((x: { anonymized: boolean }) => !x.anonymized)
                    .map((x: { id: string; groupNickname: string | null; lineDisplayName: string }) => ({
                        id: x.id,
                        name: x.groupNickname || x.lineDisplayName,
                        lineName: x.lineDisplayName,
                    }))
            )
        } catch (e) {
            console.error(e)
            setUsersError('載入群友名單失敗，請確認網路狀態')
        }
    }

    const loadPlayer = async (u: User) => {
        setPlayer(null)
        setPlayerError('')
        setQty({})
        try {
            const d = await fetch(`/api/admin/boxes/${encodeURIComponent(code)}/proxy-return?user=${encodeURIComponent(u.id)}`).then((r) => r.json())
            if (d.success) setPlayer({ checkedOut: d.checkedOut, pendingCount: d.pendingCount, rows: toRows(d.tickets) })
            else setPlayerError(d.error || '載入失敗')
        } catch (e) {
            console.error(e)
            setPlayerError('請求失敗，請確認網路狀態')
        }
    }

    const toggle = () => {
        setOpen((v) => !v)
        if (!users) loadUsers()
    }

    const pick = (u: User) => {
        setUser(u)
        setUserQuery('')
        setCardQuery('')
        loadPlayer(u)
    }

    const rows = player?.rows ?? []
    const selected = rows.flatMap((r) => latest(r.tickets, qty[r.skuId] ?? 0))
    const allocatedSelected = selected.filter((t) => t.isAllocated).length

    const submit = async () => {
        if (!user || selected.length === 0) return
        if (!reason.trim()) {
            await notify('請填寫原因，例如「11/4 LINE 告知，已同意」。', { title: '還沒填原因' })
            return
        }
        const lines = rows
            .filter((r) => (qty[r.skuId] ?? 0) > 0)
            .map((r) => `${r.label} × ${qty[r.skuId]}`)
            .join('\n')
        const effect =
            allocatedSelected === 0
                ? ''
                : backfill
                  ? `\n\n已配到的 ${allocatedSelected} 張會遞補給下一位排隊的號碼牌，沒人排隊則成為庫存。`
                  : `\n\n已配到的 ${allocatedSelected} 張不遞補，直接成為庫存${leftoverClosed ? '（群內現貨加購已關閉，只會出現在露天導出）' : '（群內現貨加購、露天導出）'}。`
        const ok = await ask(`確定替「${user.name}」退卡？\n\n${lines}${effect}\n\n原因：${reason.trim()}\n會寫入操作紀錄，無法復原。`, {
            title: '代為退卡',
            confirmText: '代為退卡',
            danger: true,
        })
        if (!ok) return
        setBusy(true)
        try {
            const res = await fetch(`/api/admin/boxes/${encodeURIComponent(code)}/proxy-return`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ ticketIds: selected.map((t) => t.id), backfill, reason: reason.trim() }),
            })
            const d = await res.json()
            if (d.success) {
                await notify(d.message)
                setReason('')
                onDone()
            } else {
                await notify(`代為退卡失敗: ${d.error}`, { title: '操作失敗' })
                // 分批處理中途失敗：前面的批次已生效，跟成功一樣更新上方清單
                if (d.partial) onDone()
            }
            await loadPlayer(user)
        } catch (e) {
            console.error(e)
            await notify('請求失敗，請確認網路狀態', { title: '操作失敗' })
        } finally {
            setBusy(false)
        }
    }

    const ukw = userQuery.trim().toLowerCase()
    const allUserMatches =
        ukw && users
            ? users.filter((u) => u.name.toLowerCase().includes(ukw) || (u.lineName?.toLowerCase().includes(ukw) ?? false))
            : []
    const userMatches = allUserMatches.slice(0, 8)
    const ckw = cardQuery.trim().toLowerCase()
    const shownRows = rows.filter(
        (r) => (qty[r.skuId] ?? 0) > 0 || !ckw || r.cardNumber.toLowerCase().includes(ckw) || cardNameMatches(r, ckw)
    )

    return (
        <section className="bg-white rounded-xl shadow-sm border border-slate-200">
            <button onClick={toggle} aria-expanded={open} className="w-full flex justify-between px-4 py-3 text-sm font-bold text-slate-700">
                <span>🙋 代為退卡</span>
                <span className="text-xs font-normal text-gray-400">{open ? '收合 ▲' : '展開 ▼'}</span>
            </button>
            {open && (
                <div className="px-4 pb-4 space-y-3 border-t pt-3">
                    <p className="text-[11px] text-gray-500">
                        群友沒有自己申請（例如過了退卡申請期限，在 LINE 上告知）、你同意退的時候，替他退。不受退卡申請期限限制；已結帳的卡不能退，要退請改開退款。
                    </p>

                    {/* 選群友 */}
                    {user ? (
                        <div className="flex items-center justify-between gap-2 text-sm bg-slate-50 rounded-lg px-3 py-2">
                            <span>
                                群友：<strong>{user.name}</strong>
                            </span>
                            <button
                                onClick={() => {
                                    setUser(null)
                                    setPlayer(null)
                                }}
                                className="text-xs underline text-gray-500"
                            >
                                換人
                            </button>
                        </div>
                    ) : (
                        <div className="space-y-1">
                            {usersError ? (
                                <div className="flex items-center justify-between gap-2 text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                                    <span>{usersError}</span>
                                    <button
                                        type="button"
                                        onClick={loadUsers}
                                        className="shrink-0 bg-white border border-red-300 px-2.5 py-1 rounded font-bold"
                                    >
                                        重試
                                    </button>
                                </div>
                            ) : (
                                <input
                                    value={userQuery}
                                    onChange={(e) => setUserQuery(e.target.value)}
                                    placeholder={users ? '搜尋群友（LINE 名稱或群組暱稱）' : '載入群友中...'}
                                    aria-label="搜尋要代為退卡的群友"
                                    className="w-full text-sm border rounded-lg px-3 py-1.5 bg-gray-50"
                                />
                            )}
                            {userMatches.length > 0 && (
                                <div className="border rounded-lg divide-y text-sm">
                                    {userMatches.map((u) => (
                                        <button key={u.id} onClick={() => pick(u)} className="w-full text-left px-3 py-2 hover:bg-slate-50">
                                            <span>{u.name}</span>
                                            {u.lineName && u.lineName !== u.name && (
                                                <span className="ml-1.5 text-xs text-gray-400">({u.lineName})</span>
                                            )}
                                        </button>
                                    ))}
                                    {allUserMatches.length > userMatches.length && (
                                        <p className="px-3 py-1.5 text-xs text-gray-400 bg-gray-50">
                                            還有 {allUserMatches.length - userMatches.length} 位符合，請繼續輸入縮小範圍
                                        </p>
                                    )}
                                </div>
                            )}
                            {ukw && users && userMatches.length === 0 && <p className="text-xs text-gray-400">找不到符合的群友</p>}
                        </div>
                    )}

                    {/* 選卡 */}
                    {user && !player && !playerError && <p className="text-xs text-gray-400">載入中...</p>}
                    {user && !player && playerError && (
                        <p className="text-xs text-red-600">
                            {playerError}
                            <button type="button" onClick={() => loadPlayer(user)} className="ml-2 underline font-bold">
                                重新載入
                            </button>
                        </p>
                    )}
                    {user && player && (
                        <>
                            {player.pendingCount > 0 && (
                                <p className="text-[11px] text-amber-800 bg-amber-50 rounded px-2 py-1.5">
                                    這位群友有 {player.pendingCount} 張審核中的退卡申請，請在上方直接審核，這裡不會列出。
                                </p>
                            )}
                            {rows.length === 0 ? (
                                <p className="text-xs text-gray-400">
                                    {player.checkedOut ? '這位群友已結帳，沒有可以退的卡；要退請改開退款。' : '這位群友在這盒沒有可以退的卡。'}
                                </p>
                            ) : (
                                <div className="space-y-2">
                                    {rows.length > 5 && (
                                        <input
                                            value={cardQuery}
                                            onChange={(e) => setCardQuery(e.target.value)}
                                            placeholder="搜尋這位群友的卡（卡號或卡名）"
                                            aria-label="搜尋可代退的卡片"
                                            className="w-full text-sm border rounded-lg px-3 py-1.5 bg-gray-50"
                                        />
                                    )}
                                    <div className="max-h-96 overflow-y-auto border rounded-lg divide-y text-xs">
                                        {shownRows.length === 0 ? (
                                            <p className="px-3 py-3 text-gray-400 text-center">找不到符合的卡片</p>
                                        ) : (
                                            shownRows.map((r) => {
                                                const q = qty[r.skuId] ?? 0
                                                const set = (n: number) => setQty({ ...qty, [r.skuId]: Math.max(0, Math.min(r.tickets.length, n)) })
                                                return (
                                                    <div key={r.skuId} className="px-3 py-2 space-y-1">
                                                        <div className="flex items-center justify-between gap-2">
                                                            <div className="flex items-center gap-1.5 min-w-0">
                                                                <span className="font-mono text-gray-500 truncate">{r.cardNumber}</span>
                                                                <span className="shrink-0 bg-slate-100 px-1.5 py-0.5 rounded font-bold text-slate-700">
                                                                    {r.rarity}
                                                                </span>
                                                                <span className="shrink-0 text-gray-500">共 {r.tickets.length}</span>
                                                            </div>
                                                            <span className="shrink-0 flex items-center gap-1">
                                                                <button
                                                                    type="button"
                                                                    onClick={() => set(q - 1)}
                                                                    disabled={q === 0}
                                                                    aria-label={`${r.label} 少退一張`}
                                                                    className="w-9 h-9 rounded border text-sm font-bold disabled:opacity-30"
                                                                >
                                                                    −
                                                                </button>
                                                                <span className="w-6 text-center font-bold text-sm">{q}</span>
                                                                <button
                                                                    type="button"
                                                                    onClick={() => set(q + 1)}
                                                                    disabled={q >= r.tickets.length}
                                                                    aria-label={`${r.label} 多退一張`}
                                                                    className="w-9 h-9 rounded border text-sm font-bold disabled:opacity-30"
                                                                >
                                                                    ＋
                                                                </button>
                                                            </span>
                                                        </div>
                                                        <div className="text-xs text-gray-800 leading-snug">{r.name}</div>
                                                    </div>
                                                )
                                            })
                                        )}
                                    </div>
                                </div>
                            )}

                            {rows.length > 0 && (
                                <>
                                    {/* 遞補或轉剩卡：只有已公布配卡（退的是配到的卡）才有差別 */}
                                    {published && (
                                        <fieldset className="space-y-1 text-xs">
                                            <legend className="font-bold text-gray-700 mb-1">退回的卡要怎麼處理？</legend>
                                            <label className="flex items-start gap-2">
                                                <input type="radio" name="backfill" checked={backfill} onChange={() => setBackfill(true)} className="mt-0.5" />
                                                <span>遞補給排隊的人（與核准退卡相同；沒人排隊則成為庫存）</span>
                                            </label>
                                            <label className="flex items-start gap-2">
                                                <input type="radio" name="backfill" checked={!backfill} onChange={() => setBackfill(false)} className="mt-0.5" />
                                                <span>
                                                    不遞補，直接轉成庫存（排隊的人維持排隊）
                                                    {leftoverClosed && <span className="block text-amber-700">群內現貨加購已關閉，只會出現在露天導出。</span>}
                                                </span>
                                            </label>
                                        </fieldset>
                                    )}
                                    <input
                                        value={reason}
                                        onChange={(e) => setReason(e.target.value)}
                                        maxLength={200}
                                        placeholder="原因（必填），例如：11/4 LINE 告知，已同意"
                                        aria-label="代為退卡的原因"
                                        className="w-full text-sm border rounded-lg px-3 py-1.5 bg-gray-50"
                                    />
                                    <button
                                        onClick={submit}
                                        disabled={busy || selected.length === 0}
                                        className="w-full bg-red-600 text-white py-2 rounded-lg font-bold text-sm disabled:opacity-40"
                                    >
                                        {busy ? '處理中...' : selected.length === 0 ? '請選要退的張數' : `替 ${user.name} 退卡 ${selected.length} 張`}
                                    </button>
                                </>
                            )}
                        </>
                    )}
                </div>
            )}
        </section>
    )
}
