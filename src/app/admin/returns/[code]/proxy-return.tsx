'use client'

import { useState } from 'react'
import { ask, notify } from '@/app/_components/dialog'

// 退卡申請頁的「代為退卡」：群友沒有自己申請（例如過了退卡申請期限，在 LINE 上告知、管理員同意）時，管理員替他退
// - 選群友 → 選每個品項要退的張數（先退排在最後面的號碼牌）→ 選遞補或不遞補 → 填原因
// - 遞補：與核准退卡相同，補給下一位排隊的號碼牌，沒人排隊則成為剩卡
// - 不遞補：直接成為剩卡（群內剩卡加購、露天導出），排隊的人維持排隊
// - 已結帳的群友不能代退（要退請改開退款）；有審核中申請的卡請在上方直接審核
// 規則在 /api/admin/boxes/[code]/proxy-return（lib/returns/return-review adminReturn）

type User = { id: string; name: string }
type Ticket = { id: number; skuId: number; ticketNo: number; isAllocated: boolean; cardNumber: string; label: string }
type Row = { skuId: number; label: string; tickets: Ticket[] }
type PlayerTickets = { checkedOut: boolean; pendingCount: number; rows: Row[] }

function toRows(tickets: Ticket[]): Row[] {
    const map = new Map<number, Row>()
    for (const t of tickets) {
        const row = map.get(t.skuId) ?? { skuId: t.skuId, label: t.label, tickets: [] }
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
    published: boolean // 已公布配卡：才有遞補 / 剩卡的選擇
    leftoverClosed: boolean // 群內剩卡加購已關閉：轉成的剩卡只會出現在露天導出
    onDone: () => void
}) {
    const [open, setOpen] = useState(false)
    const [users, setUsers] = useState<User[] | null>(null)
    const [userQuery, setUserQuery] = useState('')
    const [user, setUser] = useState<User | null>(null)
    const [player, setPlayer] = useState<PlayerTickets | null>(null)
    const [qty, setQty] = useState<Record<number, number>>({})
    const [backfill, setBackfill] = useState(true)
    const [reason, setReason] = useState('')
    const [busy, setBusy] = useState(false)

    const loadUsers = async () => {
        try {
            const u = await fetch('/api/admin/users').then((r) => r.json())
            setUsers(
                u.success
                    ? u.users
                          .filter((x: { anonymized: boolean }) => !x.anonymized)
                          .map((x: { id: string; groupNickname: string | null; lineDisplayName: string }) => ({
                              id: x.id,
                              name: x.groupNickname || x.lineDisplayName,
                          }))
                    : []
            )
        } catch (e) {
            console.error(e)
            setUsers([])
        }
    }

    const loadPlayer = async (u: User) => {
        setPlayer(null)
        setQty({})
        try {
            const d = await fetch(`/api/admin/boxes/${encodeURIComponent(code)}/proxy-return?user=${encodeURIComponent(u.id)}`).then((r) => r.json())
            if (d.success) setPlayer({ checkedOut: d.checkedOut, pendingCount: d.pendingCount, rows: toRows(d.tickets) })
            else await notify(`載入失敗: ${d.error}`, { title: '操作失敗' })
        } catch (e) {
            console.error(e)
            await notify('請求失敗，請確認網路狀態', { title: '操作失敗' })
        }
    }

    const toggle = () => {
        setOpen((v) => !v)
        if (!users) loadUsers()
    }

    const pick = (u: User) => {
        setUser(u)
        setUserQuery('')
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
                  ? `\n\n已配到的 ${allocatedSelected} 張會遞補給下一位排隊的號碼牌，沒人排隊則成為剩卡。`
                  : `\n\n已配到的 ${allocatedSelected} 張不遞補，直接成為剩卡${leftoverClosed ? '（群內剩卡加購已關閉，只會出現在露天導出）' : '（群內剩卡加購、露天導出）'}。`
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
    const userMatches = ukw && users ? users.filter((u) => u.name.toLowerCase().includes(ukw)).slice(0, 6) : []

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
                            <input
                                value={userQuery}
                                onChange={(e) => setUserQuery(e.target.value)}
                                placeholder={users ? '搜尋群友（LINE 名稱或群組暱稱）' : '載入群友中...'}
                                aria-label="搜尋要代為退卡的群友"
                                className="w-full text-sm border rounded-lg px-3 py-1.5 bg-gray-50"
                            />
                            {userMatches.length > 0 && (
                                <div className="border rounded-lg divide-y text-sm">
                                    {userMatches.map((u) => (
                                        <button key={u.id} onClick={() => pick(u)} className="w-full text-left px-3 py-1.5 hover:bg-slate-50">
                                            {u.name}
                                        </button>
                                    ))}
                                </div>
                            )}
                            {ukw && users && userMatches.length === 0 && <p className="text-xs text-gray-400">找不到符合的群友</p>}
                        </div>
                    )}

                    {/* 選卡 */}
                    {user && !player && <p className="text-xs text-gray-400">載入中...</p>}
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
                                <div className="max-h-72 overflow-y-auto border rounded-lg divide-y text-xs">
                                    {rows.map((r) => {
                                        const q = qty[r.skuId] ?? 0
                                        const set = (n: number) => setQty({ ...qty, [r.skuId]: Math.max(0, Math.min(r.tickets.length, n)) })
                                        return (
                                            <div key={r.skuId} className="flex items-center gap-2 px-3 py-1.5">
                                                <span className="flex-1 min-w-0 truncate">{r.label}</span>
                                                <span className="shrink-0 text-gray-500">共 {r.tickets.length}</span>
                                                <span className="shrink-0 flex items-center gap-1">
                                                    <button
                                                        onClick={() => set(q - 1)}
                                                        disabled={q === 0}
                                                        aria-label={`${r.label} 少退一張`}
                                                        className="w-7 h-7 rounded border disabled:opacity-30"
                                                    >
                                                        −
                                                    </button>
                                                    <span className="w-5 text-center font-bold">{q}</span>
                                                    <button
                                                        onClick={() => set(q + 1)}
                                                        disabled={q >= r.tickets.length}
                                                        aria-label={`${r.label} 多退一張`}
                                                        className="w-7 h-7 rounded border disabled:opacity-30"
                                                    >
                                                        ＋
                                                    </button>
                                                </span>
                                            </div>
                                        )
                                    })}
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
                                                <span>遞補給排隊的人（與核准退卡相同；沒人排隊則成為剩卡）</span>
                                            </label>
                                            <label className="flex items-start gap-2">
                                                <input type="radio" name="backfill" checked={!backfill} onChange={() => setBackfill(false)} className="mt-0.5" />
                                                <span>
                                                    不遞補，直接轉成剩卡（排隊的人維持排隊）
                                                    {leftoverClosed && <span className="block text-amber-700">群內剩卡加購已關閉，只會出現在露天導出。</span>}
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
