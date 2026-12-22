'use client'

import { useEffect, useRef, useState } from 'react'
import { cardNameMatches } from '@/lib/box/display-name'
import { ask, notify } from '@/app/_components/dialog'
import { newSubmissionKey } from '@/lib/order/submission'

// 訂購明細頁「群內現貨」的「代加現貨」：現場有人要多買現貨，店長直接幫他加，不用請他打開系統
// 規則與群友自己買群內現貨相同（lib/shop/place-shop-order）：只能選買得到的卡、單價是現在的現貨價；
// 加在他還沒結帳的那張群內現貨訂單，沒有就開新的一張；群內現貨停止後店長仍可代加
// 操作紀錄會記下是哪位管理員代加

type Leftover = { skuId: number; cardNumber: string; name: string; nameJp: string; rarity: string; qty: number; price: number }
type User = { id: string; name: string; lineName?: string }

export default function ProxyOrder({
    code,
    stopped,
    preset,
    onDone,
}: {
    code: string
    stopped: boolean // 群內現貨已停止（群友買不到，店長仍可代加）
    preset: { id: string; name: string; seq: number } | null // 從會員旁的「＋ 代加」帶入
    onDone: () => void
}) {
    const [open, setOpen] = useState(false)
    const [users, setUsers] = useState<User[] | null>(null)
    const [leftovers, setLeftovers] = useState<Leftover[] | null>(null)
    const [loadError, setLoadError] = useState('')
    const [userQuery, setUserQuery] = useState('')
    const [user, setUser] = useState<User | null>(null)
    const [cardQuery, setCardQuery] = useState('')
    const [cart, setCart] = useState<Record<number, number>>({})
    const [busy, setBusy] = useState(false)
    const busyRef = useRef(false)
    // 這次要送出的內容（群友 + 品項）與它的冪等鍵；內容變了就換新的鍵
    const submission = useRef<{ for: string; key: string } | null>(null)

    const load = async () => {
        setLoadError('')
        try {
            const [u, l] = await Promise.all([
                fetch('/api/admin/users').then((r) => r.json()),
                fetch(`/api/admin/boxes/${encodeURIComponent(code)}/shop-orders?stock=1`).then((r) => r.json()),
            ])
            if (!u.success || !l.success) {
                setLoadError(!l.success ? l.error || '載入庫存清單失敗' : u.error || '載入群友名單失敗')
            }
            setUsers(
                u.success
                    ? u.users
                          .filter((x: { status: string; anonymized: boolean }) => x.status === 'APPROVED' && !x.anonymized)
                          .map((x: { id: string; groupNickname: string | null; lineDisplayName: string }) => ({
                              id: x.id,
                              name: x.groupNickname || x.lineDisplayName,
                              lineName: x.lineDisplayName,
                          }))
                    : []
            )
            setLeftovers(l.success ? (l.stock as Leftover[]) : null)
        } catch (e) {
            console.error(e)
            setLoadError('載入失敗，請確認網路狀態')
            setLeftovers(null)
        }
    }

    // 從會員旁的「＋ 代加」開啟：帶入群友並展開
    useEffect(() => {
        if (!preset) return
        let ignore = false
        Promise.resolve().then(() => {
            if (ignore) return
            setOpen(true)
            setUser({ id: preset.id, name: preset.name })
            setUserQuery('')
            setCart({})
            document.getElementById('proxy-order')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
            return load()
        })
        return () => {
            ignore = true
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [preset?.seq])

    const toggle = () => {
        setOpen((v) => !v)
        if (!users) load()
    }

    const canBuy = (i: Leftover) => i.qty > 0
    const setQty = (i: Leftover, qty: number) =>
        setCart((prev) => {
            const next = { ...prev }
            const q = Math.max(0, Math.min(i.qty, qty))
            if (q === 0) delete next[i.skuId]
            else next[i.skuId] = q
            return next
        })

    const submit = async () => {
        if (!user || !leftovers) return
        const items = Object.entries(cart).map(([skuId, qty]) => ({ skuId: Number(skuId), qty }))
        const lines = items
            .map(({ skuId, qty }) => {
                const i = leftovers.find((x) => x.skuId === skuId)
                return i ? `${i.cardNumber} ${i.name}（${i.rarity}）$${i.price} × ${qty}` : ''
            })
            .join('\n')
        const closedWarn = stopped ? '\n\n⚠️ 群內現貨已停止，請確認這些卡還在手上。' : ''
        const ok = await ask(`確定替「${user.name}」加入這些庫存？\n\n${lines}\n\n會寫入操作紀錄，群友在「我的訂單」看得到。${closedWarn}`, {
            title: '代加現貨',
            confirmText: '加入',
            danger: true,
        })
        if (!ok || busyRef.current) return
        busyRef.current = true
        setBusy(true)
        // 冪等鍵：同一位群友、同樣的卡重送時沿用，沒收到回應再按一次也不會重複加
        const keyFor = JSON.stringify([user.id, items])
        if (submission.current?.for !== keyFor) submission.current = { for: keyFor, key: newSubmissionKey() }
        try {
            const prices = Object.fromEntries(items.map(({ skuId }) => [skuId, leftovers.find((x) => x.skuId === skuId)?.price ?? 0]))
            const res = await fetch(`/api/admin/boxes/${encodeURIComponent(code)}/shop-orders`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ action: 'add', userId: user.id, items, prices, submissionKey: submission.current.key }),
            })
            const d = await res.json()
            if (d.success) {
                submission.current = null
                setCart({})
                onDone()
            }
            void notify(d.success ? d.message : '代加失敗: ' + d.error, { title: d.success ? '代加完成' : '操作失敗' })
            await load()
        } catch (e) {
            console.error(e)
            void notify('沒收到伺服器回應，請確認網路狀態。\n可以直接再按一次「加入」，不會重複代加；或重新整理看分卡清單是否已加入。', {
                title: '操作失敗',
            })
        } finally {
            busyRef.current = false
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
    const shown = (leftovers ?? []).filter(
        (i) => cart[i.skuId] || !ckw || i.cardNumber.toLowerCase().includes(ckw) || cardNameMatches(i, ckw)
    )
    const cartQty = Object.values(cart).reduce((sum, q) => sum + q, 0)

    return (
        <section id="proxy-order" className="bg-white rounded-xl shadow-sm border border-slate-200 scroll-mt-28">
            <button onClick={toggle} aria-expanded={open} className="w-full flex justify-between px-4 py-3 text-sm font-bold text-slate-700">
                <span>🛍️ 代加現貨</span>
                <span className="text-xs font-normal text-gray-400">{open ? '收合 ▲' : '展開 ▼'}</span>
            </button>
            {open && (
                <div className="px-4 pb-4 space-y-3 border-t pt-3">
                    <p className="text-[11px] text-gray-500">
                        現場有人要多買現貨時，替他加入；規則和群友自己買現貨一樣，單價是現在的現貨價，加在他還沒結帳的那張現貨訂單。
                    </p>
                    {stopped && (
                        <p className="text-[11px] text-amber-800 bg-amber-50 rounded px-2 py-1.5">
                            ⚠️ 群內現貨已停止（群友買不到），代加前請確認卡還在手上。
                        </p>
                    )}

                    {/* 選群友 */}
                    {user ? (
                        <div className="flex items-center justify-between gap-2 text-sm bg-slate-50 rounded-lg px-3 py-2">
                            <span>
                                群友：<strong>{user.name}</strong>
                            </span>
                            <button onClick={() => setUser(null)} className="text-xs underline text-gray-500">
                                換人
                            </button>
                        </div>
                    ) : (
                        <div className="space-y-1">
                            <input
                                value={userQuery}
                                onChange={(e) => setUserQuery(e.target.value)}
                                placeholder={users ? '搜尋群友（LINE 名稱或群組暱稱）' : '載入群友中...'}
                                aria-label="搜尋要代加的群友"
                                className="w-full text-sm border rounded-lg px-3 py-1.5 bg-gray-50"
                            />
                            {userMatches.length > 0 && (
                                <div className="border rounded-lg divide-y text-sm">
                                    {userMatches.map((u) => (
                                        <button key={u.id} onClick={() => setUser(u)} className="w-full text-left px-3 py-2 hover:bg-slate-50">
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
                            {ukw && users && userMatches.length === 0 && <p className="text-xs text-gray-400">找不到已核准的群友</p>}
                        </div>
                    )}

                    {/* 選剩卡 */}
                    <input
                        value={cardQuery}
                        onChange={(e) => setCardQuery(e.target.value)}
                        placeholder="搜尋庫存（卡號後幾碼或卡名）"
                        aria-label="搜尋庫存"
                        className="w-full text-sm border rounded-lg px-3 py-1.5 bg-gray-50"
                    />
                    <div className="max-h-96 overflow-y-auto border rounded-lg divide-y text-xs">
                        {loadError ? (
                            <div className="px-3 py-3 text-red-700 bg-red-50 flex items-center justify-between gap-2">
                                <span>{loadError}</span>
                                <button onClick={load} className="shrink-0 bg-white border border-red-300 px-2.5 py-1 rounded font-bold text-red-700">
                                    重試
                                </button>
                            </div>
                        ) : leftovers === null ? (
                            <p className="px-3 py-2 text-gray-400">載入庫存中...</p>
                        ) : shown.length === 0 ? (
                            <p className="px-3 py-2 text-gray-400">{leftovers.length === 0 ? '目前沒有庫存。' : '找不到符合的庫存'}</p>
                        ) : (
                            shown.map((i) => {
                                const q = cart[i.skuId] ?? 0
                                const ok = canBuy(i)
                                return (
                                    <div key={i.skuId} className={`px-3 py-2 space-y-1 ${ok ? '' : 'opacity-50'}`}>
                                        <div className="flex items-center justify-between gap-2">
                                            <div className="flex items-center gap-1.5 min-w-0">
                                                <span className="text-gray-500 font-mono truncate">{i.cardNumber}</span>
                                                <span className="shrink-0 bg-slate-100 px-1.5 py-0.5 rounded font-bold text-slate-700">{i.rarity}</span>
                                                <span className="shrink-0 text-gray-500">剩 {i.qty}・${i.price}</span>
                                            </div>
                                            {ok ? (
                                                <span className="shrink-0 flex items-center gap-1">
                                                    <button
                                                        onClick={() => setQty(i, q - 1)}
                                                        disabled={q === 0}
                                                        aria-label={`${i.cardNumber} ${i.rarity} 減一張`}
                                                        className="w-9 h-9 rounded border text-sm font-bold disabled:opacity-30"
                                                    >
                                                        −
                                                    </button>
                                                    <span className="w-6 text-center font-bold text-sm">{q}</span>
                                                    <button
                                                        onClick={() => setQty(i, q + 1)}
                                                        disabled={q >= i.qty}
                                                        aria-label={`${i.cardNumber} ${i.rarity} 加一張`}
                                                        className="w-9 h-9 rounded border text-sm font-bold disabled:opacity-30"
                                                    >
                                                        ＋
                                                    </button>
                                                </span>
                                            ) : (
                                                <span className="shrink-0 text-[11px] text-gray-500">尚未定價</span>
                                            )}
                                        </div>
                                        <div className="text-xs text-gray-800 leading-snug">{i.name}</div>
                                    </div>
                                )
                            })
                        )}
                    </div>

                    <button
                        onClick={submit}
                        disabled={busy || !user || cartQty === 0}
                        className="w-full bg-slate-800 text-white py-2 rounded-lg font-bold text-sm disabled:opacity-40"
                    >
                        {busy ? '處理中...' : !user ? '請先選群友' : cartQty === 0 ? '請選庫存' : `替 ${user.name} 加入 ${cartQty} 張`}
                    </button>
                </div>
            )}
        </section>
    )
}
