'use client'

import { useEffect, useState } from 'react'
import { useParams } from 'next/navigation'
import AdminHeader, { adminHome } from '@/app/admin/_components/admin-header'
import { ask, notify } from '@/app/_components/dialog'
import ProxyReturn from './proxy-return'
import { notifyAdminNavChanged } from '@/app/admin/_components/admin-nav'

// 退卡申請審核：玩家截單後申請退卡，核准後才生效
// 已配到的卡核准退回後，會自動遞補給同品項下一位號碼牌（跳過退卡的本人）
// 依玩家分組，玩家底下同一個品項合併成一列；可整位玩家一起、或單一品項核准 / 駁回（/api/admin/boxes/[code]/returns）
// 下方「代為退卡」：群友沒有申請（例如過了退卡申請期限）時由管理員替他退，可選遞補或直接轉成剩卡（proxy-return.tsx）

type Request = {
    id: number
    skuId: number
    ticketNo: number
    isAllocated: boolean
    requestedAt: string
    userId: string
    userName: string
    cardNumber: string
    label: string
}
type SkuRow = { skuId: number; label: string; cardNumber: string; tickets: Request[] }
type PlayerGroup = { userId: string; userName: string; firstAt: string; tickets: Request[]; rows: SkuRow[] }
// 申請人的退卡紀錄（只算配到後才退的）：審核時判斷是不是常常配到又退
type History = { allocated: number; returnedHere: number; returnedElsewhere: number; elsewhereBoxes: number }
type BoxInfo = { name: string; archived: boolean; published: boolean; leftoverClosed: boolean }

async function loadReturns(code: string): Promise<{ box: BoxInfo | null; requests: Request[]; history: Record<string, History>; error: string }> {
    try {
        const res = await fetch(`/api/admin/boxes/${encodeURIComponent(code)}/returns`)
        const data = await res.json()
        if (data.success) return { box: data.box, requests: data.requests, history: data.history ?? {}, error: '' }
        return { box: null, requests: [], history: {}, error: data.error }
    } catch (e) {
        console.error(e)
        return { box: null, requests: [], history: {}, error: '載入失敗，請稍後再試' }
    }
}

// 依玩家分組（最早申請的玩家在前），玩家底下依卡號合併同一品項
function groupByPlayer(requests: Request[]): PlayerGroup[] {
    const players = new Map<string, PlayerGroup>()
    for (const r of requests) {
        const p = players.get(r.userId) ?? { userId: r.userId, userName: r.userName, firstAt: r.requestedAt, tickets: [], rows: [] }
        p.tickets.push(r)
        const row = p.rows.find((x) => x.skuId === r.skuId)
        if (row) row.tickets.push(r)
        else p.rows.push({ skuId: r.skuId, label: r.label, cardNumber: r.cardNumber, tickets: [r] })
        players.set(r.userId, p)
    }
    for (const p of players.values()) p.rows.sort((a, b) => a.label.localeCompare(b.label, 'ja', { numeric: true }))
    return [...players.values()]
}

export default function Returns() {
    const { code } = useParams<{ code: string }>()
    const [result, setResult] = useState<Awaited<ReturnType<typeof loadReturns>> | null>(null)
    const [busy, setBusy] = useState(false)

    useEffect(() => {
        let ignore = false
        loadReturns(code).then((r) => {
            if (!ignore) setResult(r)
        })
        return () => {
            ignore = true
        }
    }, [code])

    // what：確認視窗裡的說明，例如「小明 全部 5 張」「小明 ROTD-JP003 …（R）× 2」
    const review = async (tickets: Request[], approve: boolean, what: string) => {
        const action = approve ? '核准' : '駁回'
        const allocated = tickets.filter((t) => t.isAllocated).length
        const note = approve
            ? allocated > 0
                ? `\n其中 ${allocated} 張已配到，核准後會遞補給下一位號碼牌，沒有人排隊則成為庫存。`
                : ''
            : '\n駁回後這些卡會維持原本狀態，群友會看到退卡被駁回（日後需要時可改用代為退卡）。'
        const ok = await ask(`確定${action} ${what} 的退卡申請？${note}`, {
            title: `${action}退卡申請`,
            confirmText: approve ? '核准並退卡' : '確定駁回',
            cancelText: approve ? '先再看看' : '先不駁回',
            danger: approve, // 核准會遞補或變庫存，無法復原
        })
        if (!ok) return
        setBusy(true)
        try {
            const res = await fetch(`/api/admin/boxes/${encodeURIComponent(code)}/returns`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ ticketIds: tickets.map((t) => t.id), approve }),
            })
            const data = await res.json()
            if (data.success) {
                // 待審退卡數變了：頁首紅點跟著更新
                notifyAdminNavChanged()
                await notify(data.message)
            } else {
                // 分批處理中途失敗：前面的批次已生效，紅點也要更新
                if (data.partial) notifyAdminNavChanged()
                await notify(`${action}失敗: ${data.error}`, { title: '操作失敗' })
            }
            setResult(await loadReturns(code))
        } catch (e) {
            console.error(e)
            await notify('請求失敗，請確認網路狀態', { title: '操作失敗' })
        } finally {
            setBusy(false)
        }
    }

    if (!result) return <div className="p-8 text-center text-gray-500">載入退卡申請中...</div>
    const groups = groupByPlayer(result.requests)

    return (
        <main className="min-h-screen bg-gray-100 pb-12 text-gray-800">
            <AdminHeader title="↩️ 退卡申請" backHref={adminHome(code)} />

            <div className="max-w-2xl mx-auto p-4 space-y-3">
                {result.error ? (
                    <div className="bg-red-50 border border-red-200 text-red-700 text-sm p-3 rounded-lg">{result.error}</div>
                ) : (
                    <>
                        <p className="text-xs text-gray-500">
                            核准後才生效；已配到的卡核准退回後，會自動遞補給同品項下一位號碼牌（跳過退卡的本人），沒有其他人排隊則成為庫存。
                            可以單項處理，多筆申請時也可在卡片底部整批核准或駁回。
                        </p>
                        {groups.length === 0 ? (
                            <p className="bg-white rounded-xl shadow-sm border border-slate-200 text-xs text-gray-400 text-center py-6">
                                目前沒有待審核的退卡申請。
                            </p>
                        ) : (
                            groups.map((p) => (
                                <section key={p.userId} className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden">
                                    {/* 群友基本資訊與歷史退卡紀錄（整批操作改放卡片底部，先看清品項再決定） */}
                                    <div className="px-4 pt-3 pb-2 bg-slate-50 border-b border-slate-200 space-y-0.5">
                                        <div className="flex items-center justify-between gap-2">
                                            <div className="flex items-center gap-1.5 text-sm">
                                                <strong>{p.userName}</strong>
                                                <span className="text-[11px] font-bold bg-amber-100 text-amber-800 px-1.5 py-0.5 rounded">
                                                    申請退 {p.tickets.length} 張
                                                </span>
                                            </div>
                                            <div className="text-[10px] text-gray-400">最早 {new Date(p.firstAt).toLocaleString()}</div>
                                        </div>
                                        <HistoryLine h={result.history[p.userId]} />
                                    </div>
                                    {/* 品項：同一品項多張合併，單獨處理；統一左「駁回」、右「核准」方向 */}
                                    <div className="divide-y divide-slate-100">
                                        {p.rows.map((row) => {
                                            const allocated = row.tickets.filter((t) => t.isAllocated).length
                                            const what = `${p.userName} ${row.label} × ${row.tickets.length}`
                                            return (
                                                <div key={row.skuId} className="px-4 py-2.5 flex flex-wrap items-center gap-2 text-xs">
                                                    <div className="flex-1 min-w-40">
                                                        <div className="text-gray-700">
                                                            {row.label} <strong>× {row.tickets.length}</strong>
                                                            {allocated > 0 && (
                                                                <span className="ml-1 bg-emerald-100 text-emerald-800 px-1.5 rounded">已配到 {allocated}</span>
                                                            )}
                                                        </div>
                                                        <div className="text-[10px] text-blue-600">
                                                            {row.tickets.map((t) => `#${t.ticketNo}`).join(' ')}
                                                        </div>
                                                    </div>
                                                    <div className="flex items-center gap-2 shrink-0">
                                                        <button
                                                            type="button"
                                                            onClick={() => review(row.tickets, false, what)}
                                                            disabled={busy}
                                                            className="border border-red-300 bg-white hover:bg-red-50 text-red-700 px-3.5 py-2 rounded-lg font-bold disabled:opacity-50"
                                                        >
                                                            駁回
                                                        </button>
                                                        <button
                                                            type="button"
                                                            onClick={() => review(row.tickets, true, what)}
                                                            disabled={busy}
                                                            className="border border-emerald-600 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 px-3.5 py-2 rounded-lg font-bold disabled:opacity-50"
                                                        >
                                                            核准
                                                        </button>
                                                    </div>
                                                </div>
                                            )
                                        })}
                                    </div>
                                    {/* 多張或多品項才顯示底部整批操作列，左右隔離防手滑 */}
                                    {(p.rows.length > 1 || p.tickets.length > 1) && (
                                        <div className="px-4 py-2.5 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-3">
                                            <button
                                                type="button"
                                                onClick={() => review(p.tickets, false, `${p.userName} 全部 ${p.tickets.length} 張`)}
                                                disabled={busy}
                                                className="text-xs font-bold text-red-700 underline underline-offset-2 py-1.5 px-2 disabled:opacity-50"
                                            >
                                                全部駁回
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => review(p.tickets, true, `${p.userName} 全部 ${p.tickets.length} 張`)}
                                                disabled={busy}
                                                className="bg-emerald-600 hover:bg-emerald-700 text-white px-4 py-2 rounded-lg text-xs font-bold disabled:opacity-50"
                                            >
                                                ✓ 全部核准（{p.tickets.length} 張）
                                            </button>
                                        </div>
                                    )}
                                </section>
                            ))
                        )}
                        {result.box && !result.box.archived && (
                            <ProxyReturn
                                code={code}
                                published={result.box.published}
                                leftoverClosed={result.box.leftoverClosed}
                                onDone={async () => setResult(await loadReturns(code))}
                            />
                        )}
                    </>
                )}
            </div>
        </main>
    )
}

// 「這盒配到 12 張・之前已退 2 張｜其他卡盒退過 5 張（2 盒）」；有退過的用橘色提醒
function HistoryLine({ h }: { h: History | undefined }) {
    if (!h) return null
    const returned = h.returnedHere + h.returnedElsewhere > 0
    return (
        <div className={`text-[10px] ${returned ? 'text-amber-700' : 'text-gray-500'}`}>
            這盒配到 {h.allocated} 張{h.returnedHere > 0 && `・之前已退 ${h.returnedHere} 張`}｜
            {h.returnedElsewhere > 0 ? `其他卡盒退過 ${h.returnedElsewhere} 張（${h.elsewhereBoxes} 盒）` : '其他卡盒沒有退過配到的卡'}
        </div>
    )
}
