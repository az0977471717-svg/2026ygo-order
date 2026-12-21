'use client'

import { useEffect, useState } from 'react'
import { cardNameMatches } from '@/lib/box/display-name'
import { useParams } from 'next/navigation'
import AdminHeader, { adminHome } from '@/app/admin/_components/admin-header'
import { ask, notify } from '@/app/_components/dialog'
import PickLinks from './pick-links'
import ProxyOrder from './proxy-order'

// 後台訂購明細 / 分卡清單（同一頁）
// - 配卡前：每位會員依號碼牌列出訂了哪些卡，可取消號碼牌（×）
// - 公布配卡後：同一頁就是分卡清單，配到的照著分；沒配到的預設隱藏
// - 搜尋：會員名稱、卡號 / 卡名，或號碼牌（#3 或 3）；號碼牌只屬於一位會員，查號碼牌就知道是誰

type Item = {
    skuId: number
    cardNumber: string
    name: string // 顯示名稱：有中文名用中文名，沒有用日文名
    nameJp: string // 日文官方卡名
    rarity: string
    qty: number
    state: 'ordered' | 'got' | 'missed'
    cancelIds: number[]
    pending: number
}
type TicketGroup = { ticketNo: number; isAddon: boolean; items: Item[] }
type Member = {
    id: string
    name: string
    qty: number
    gotQty: number
    missedQty: number
    pending: number
    checkedOut: boolean
    tickets: TicketGroup[]
}
type Result = {
    box: {
        code: string
        name: string
        status: string
        allocatedAt: string | null
        pricesLockedAt: string | null
        leftoverClosedAt: string | null
    } | null
    members: Member[]
    error: string
}

async function loadOrders(code: string): Promise<Result> {
    try {
        const res = await fetch(`/api/admin/boxes/${encodeURIComponent(code)}/orders`)
        const data = await res.json()
        return data.success
            ? { box: data.box, members: data.members, error: '' }
            : { box: null, members: [], error: data.error }
    } catch (e) {
        console.error(e)
        return { box: null, members: [], error: '載入失敗，請稍後再試' }
    }
}

// 依搜尋字篩選：
// - #N：比對分卡編號（第 N 號）或號碼牌（牌 #N）
// - 純數字（如 015）：同時比對分卡編號、號碼牌、會員名稱與卡號／卡名
// - 一般關鍵字：比對會員名稱或卡號／卡名
function filterMembers(members: Member[], keyword: string, pickNo: Map<string, number>): Member[] {
    const kw = keyword.trim().toLowerCase()
    if (!kw) return members
    const hashMatch = kw.match(/^#(\d+)$/)
    if (hashMatch) {
        const no = Number(hashMatch[1])
        return members
            .map((m) => (pickNo.get(m.id) === no ? m : { ...m, tickets: m.tickets.filter((g) => g.ticketNo === no) }))
            .filter((m) => m.tickets.length > 0)
    }
    const pureNum = kw.match(/^\d+$/) ? Number(kw) : null
    return members
        .map((m) => {
            if (m.name.toLowerCase().includes(kw) || (pureNum !== null && pickNo.get(m.id) === pureNum)) return m
            const tickets = m.tickets
                .map((g) => {
                    if (pureNum !== null && g.ticketNo === pureNum) return g
                    return {
                        ...g,
                        items: g.items.filter((i) => i.cardNumber.toLowerCase().includes(kw) || cardNameMatches(i, kw)),
                    }
                })
                .filter((g) => g.items.length > 0)
            return { ...m, tickets }
        })
        .filter((m) => m.tickets.length > 0)
}

export default function AdminOrders() {
    const { code } = useParams<{ code: string }>()
    const [result, setResult] = useState<Result | null>(null)
    const [showMissed, setShowMissed] = useState(false)
    const [keyword, setKeyword] = useState('')
    const [busy, setBusy] = useState(false)
    // 分卡分組連結產生後固定的編號（群友 id → 編號）；沒有連結時依目前名稱順序編號
    const [pickNumbers, setPickNumbers] = useState<Record<string, number> | null>(null)
    // 代加剩卡、取消後讓分卡分組面板重新載入
    const [refreshKey, setRefreshKey] = useState(0)
    // 會員旁的「＋ 代加」：帶入代加剩卡面板
    const [proxyPreset, setProxyPreset] = useState<{ id: string; name: string; seq: number } | null>(null)
    const reload = async () => {
        setResult(await loadOrders(code))
        setRefreshKey((k) => k + 1)
    }

    useEffect(() => {
        let ignore = false
        loadOrders(code).then((r) => {
            if (!ignore) setResult(r)
        })
        return () => {
            ignore = true
        }
    }, [code])

    // 管理員取消一張（同號碼牌同卡有多張時，取消最後一筆）
    const handleCancel = async (m: Member, g: TicketGroup, item: Item) => {
        const ok = await ask(`確定取消 ${m.name} 號碼牌 #${g.ticketNo} 的「${item.name}（${item.rarity}）」1 張？`, {
            title: '取消號碼牌',
            confirmText: '確定取消',
            danger: true,
        })
        if (!ok) return
        setBusy(true)
        try {
            const res = await fetch(`/api/tickets/${item.cancelIds[0]}/cancel`, { method: 'POST' })
            const data = await res.json()
            if (!data.success) await notify('取消失敗: ' + data.error, { title: '操作失敗' })
            await reload()
        } catch (e) {
            console.error(e)
            await notify('取消請求失敗，請確認伺服器狀態', { title: '操作失敗' })
        } finally {
            setBusy(false)
        }
    }

    if (!result) return <div className="p-8 text-center text-gray-500">載入訂購明細中...</div>

    if (result.error || !result.box) {
        return (
            <main className="min-h-screen bg-gray-100 text-gray-800">
                <AdminHeader title="📋 訂購明細" backHref={adminHome(code)} />
                <p className="p-8 text-center text-gray-500">{result.error || '找不到此卡盒'}</p>
            </main>
        )
    }

    const published = !!result.box.allocatedAt
    const isArchived = result.box.status === 'ARCHIVED'
    const visible = (i: Item) => i.state !== 'missed' || showMissed
    // 公布後：配到卡的會員依清單順序編號（第 1 號、第 2 號…）；產生分卡分組連結後改用固定的編號（後來加的接在最後）
    const pickNo = new Map<string, number>(
        !published
            ? []
            : pickNumbers
              ? Object.entries(pickNumbers)
              : result.members.filter((m) => m.gotQty > 0).map((m, i) => [m.id, i + 1] as const)
    )
    const filtered = filterMembers(result.members, keyword, pickNo)
        // 公布後沒配到的卡預設隱藏，整位會員都沒有可顯示的卡就不列
        .map((m) => ({
            ...m,
            tickets: m.tickets
                .map((g) => ({ ...g, items: g.items.filter(visible) }))
                .filter((g) => g.items.length > 0),
        }))
        .filter((m) => m.tickets.length > 0)
    const totalQty = result.members.reduce((sum, m) => sum + (published ? m.gotQty : m.qty), 0)
    const memberCount = result.members.filter((m) => (published ? m.gotQty : m.qty) > 0).length

    return (
        <main className="min-h-screen bg-gray-100 pb-12 text-gray-800">
            <AdminHeader
                title={published ? '📋 分卡清單' : '📋 訂購明細'}
                subtitle={`${memberCount} 位會員・${published ? '配到' : '訂購'} ${totalQty} 張`}
                backHref={adminHome(code)}
            />

            <div className="max-w-2xl mx-auto p-4 space-y-3">
                {isArchived && (
                    <div className="bg-slate-100 border border-slate-300 text-slate-700 text-xs p-3 rounded-lg">
                        📦 這次單卡預購已結束，目前僅供查看，不能再代加現貨或取消號碼牌。
                    </div>
                )}
                {/* 開盒當天：切成幾組免登入的分卡連結給幫忙的人 */}
                {published && (
                    <PickLinks code={result.box.code} memberCount={memberCount} refreshKey={refreshKey} archived={isArchived} onNumbers={setPickNumbers} />
                )}
                {/* 現場有人要多買剩卡：管理員代加（只限公布配卡後且未結束） */}
                {published && !isArchived && (
                    <ProxyOrder
                        code={result.box.code}
                        pricesLocked={!!result.box.pricesLockedAt}
                        leftoverClosed={!!result.box.leftoverClosedAt}
                        preset={proxyPreset}
                        onDone={reload}
                    />
                )}

                <div className="flex items-center gap-2">
                    <input
                        value={keyword}
                        onChange={(e) => setKeyword(e.target.value)}
                        placeholder="搜尋會員、卡號 / 卡名、分卡號或號碼牌（#3）"
                        aria-label="搜尋會員、卡號、卡名或號碼牌"
                        className="flex-1 min-w-0 text-sm border rounded-lg px-3 py-1.5 bg-white"
                    />
                    {published && (
                        <label className="flex items-center gap-1 text-xs text-gray-600 shrink-0">
                            <input type="checkbox" checked={showMissed} onChange={(e) => setShowMissed(e.target.checked)} />
                            顯示沒配到
                        </label>
                    )}
                </div>
                <p className="text-[10px] text-gray-400 px-1">
                    <span className="bg-yellow-100 text-yellow-800 px-1 rounded">庫存</span> 公布配卡後買的・
                    <span className="text-amber-700">↩</span> 退卡審核中
                    {!published && !isArchived && '・× 取消一張（會寫入操作紀錄）'}
                </p>

                {filtered.length === 0 && (
                    <p className="text-xs text-gray-400 text-center py-6">
                        {keyword.trim() ? '找不到符合的資料。' : published ? '沒有會員配到卡。' : '目前還沒有人訂購。'}
                    </p>
                )}

                {filtered.map((m) => (
                    <section key={m.id} className="bg-white rounded-xl shadow-sm border border-slate-200">
                        <div className="flex items-center justify-between gap-2 px-4 py-2.5 border-b">
                            <span className="font-bold min-w-0 truncate">
                                {pickNo.has(m.id) && (
                                    <span className="inline-block bg-blue-600 text-white text-xs font-black px-1.5 py-0.5 rounded mr-1.5 align-middle">
                                        第 {pickNo.get(m.id)} 號
                                    </span>
                                )}
                                {m.name}
                                {m.checkedOut && (
                                    <span className="ml-2 text-[11px] font-bold bg-emerald-100 text-emerald-800 px-1.5 py-0.5 rounded">已結帳</span>
                                )}
                                {m.pending > 0 && (
                                    <span className="ml-2 text-[11px] font-bold bg-amber-100 text-amber-800 px-1.5 py-0.5 rounded">
                                        退卡審核 {m.pending}
                                    </span>
                                )}
                            </span>
                            <span className="text-xs text-gray-500 shrink-0">
                                {published && !isArchived && (
                                    <button
                                        onClick={() => setProxyPreset({ id: m.id, name: m.name, seq: Date.now() })}
                                        className="mr-2 text-[11px] text-slate-600 border border-slate-300 px-1.5 py-0.5 rounded"
                                    >
                                        ＋ 代加
                                    </button>
                                )}
                                {published ? (
                                    <>
                                        配到 <strong className="text-emerald-700 text-base">{m.gotQty}</strong> 張
                                        {m.missedQty > 0 && <>・未配到 {m.missedQty}</>}
                                    </>
                                ) : (
                                    <>
                                        訂購 <strong className="text-emerald-700 text-base">{m.qty}</strong> 張
                                    </>
                                )}
                            </span>
                        </div>
                        <div className="divide-y divide-gray-100 text-sm">
                            {m.tickets.map((g) => (
                                <div key={g.ticketNo} className="flex gap-2.5 px-3 py-2">
                                    <div className="shrink-0 w-14 text-center pt-0.5">
                                        <div className="font-black text-xs text-blue-700">牌 #{g.ticketNo}</div>
                                        {g.isAddon && (
                                            <div className="text-[10px] bg-yellow-100 text-yellow-800 rounded mt-0.5">庫存</div>
                                        )}
                                    </div>
                                    <div className="flex-1 min-w-0 divide-y divide-gray-50">
                                        {g.items.map((item) => {
                                            const missed = item.state === 'missed'
                                            return (
                                                <div key={`${item.state}-${item.skuId}`} className="py-1 first:pt-0 last:pb-0 space-y-0.5">
                                                    <div className="flex items-center justify-between gap-2">
                                                        <div className="flex items-center gap-1.5 min-w-0">
                                                            <span className="text-[11px] font-mono text-gray-400 truncate">{item.cardNumber}</span>
                                                            {/* 稀有度固定顯示（分卡時要看），卡名放第二行不被擠壓 */}
                                                            <span
                                                                className={`shrink-0 text-[11px] font-bold px-1.5 rounded ${
                                                                    missed ? 'bg-gray-100 text-gray-400' : 'bg-indigo-50 text-indigo-700'
                                                                }`}
                                                            >
                                                                {item.rarity}
                                                            </span>
                                                        </div>
                                                        <div className="flex items-center gap-1.5 shrink-0">
                                                            {item.pending > 0 && (
                                                                <span className="text-[11px] text-amber-700" title="退卡審核中">↩{item.pending}</span>
                                                            )}
                                                            <span className={`font-bold ${missed ? 'text-gray-400' : 'text-emerald-700'}`}>
                                                                × {item.qty}
                                                            </span>
                                                            {!published && !isArchived && item.cancelIds.length > 0 && (
                                                                <button
                                                                    onClick={() => handleCancel(m, g, item)}
                                                                    disabled={busy}
                                                                    className="min-w-8 min-h-8 inline-flex items-center justify-center rounded border border-gray-200 text-gray-400 hover:text-red-600 hover:border-red-300 leading-none disabled:opacity-40"
                                                                    aria-label={`取消 ${m.name} 號碼牌 #${g.ticketNo} 的 ${item.name} 一張`}
                                                                    title="取消一張"
                                                                >
                                                                    ×
                                                                </button>
                                                            )}
                                                        </div>
                                                    </div>
                                                    <div className={`text-sm leading-snug ${missed ? 'text-gray-400 line-through' : 'text-gray-800'}`}>
                                                        {item.name}
                                                    </div>
                                                </div>
                                            )
                                        })}
                                    </div>
                                </div>
                            ))}
                        </div>
                    </section>
                ))}
            </div>
        </main>
    )
}
