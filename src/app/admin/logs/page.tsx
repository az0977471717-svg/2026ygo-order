'use client'

import { useEffect, useRef, useState } from 'react'
import AdminHeader from '@/app/admin/_components/admin-header'
import AdminOnly from '@/app/admin/_components/admin-only'
import SystemTabs from '@/app/admin/_components/system-tabs'
import { notify } from '@/app/_components/dialog'

// 操作紀錄（只有管理員）：誰、什麼時候、在哪個卡盒做了什麼；在頁首「系統」分頁底下（system-tabs）
// - 預設只列後台操作（管理員、助手）；勾「包含群友的操作」才列出結帳、申請退卡等
// - 篩選：卡盒、操作人、群友、分類；一次 50 筆，「載入更多」往下讀
// - 群友：追蹤某位會員的下單、重送、取消、退卡、結帳等（他自己做的與別人對他做的），選了一定包含群友的操作
// - 每筆可展開看原始的變更前 / 後資料
// - 下載 CSV：依目前的篩選條件
// - 超過保留期限（預設 1 年）的紀錄每天自動清除，計算會用到的類型與下單紀錄不刪（lib/audit/retention.ts）

type LogRow = {
    id: number
    createdAt: string
    actionType: string
    action: string
    category: string
    actorName: string
    actorRole: string | null
    targetName: string | null
    box: { code: string; name: string } | null
    summary: string
    beforeVal: unknown
    afterVal: unknown
}
type Options = {
    actors: { id: string; name: string; role: string; pastRole: string | null }[]
    members: { id: string; name: string }[]
    boxes: { id: number; code: string; name: string }[]
    categories: { value: string; label: string }[]
}
type Retention = {
    days: number
    keepActions: string[]
    lastCleanup: { at: string; deleted: number } | null
    expiringCount: number
    expiringBefore: string
}
type Filters = { box: string; actor: string; member: string; category: string; players: boolean }

const ROLE_NAMES: Record<string, string> = { ADMIN: '管理員', ASSISTANT: '助手', PLAYER: '群友' }
const EMPTY_FILTERS: Filters = { box: '', actor: '', member: '', category: '', players: false }

function queryOf(f: Filters, cursor?: number) {
    const q = new URLSearchParams()
    if (f.box) q.set('box', f.box)
    if (f.actor) q.set('actor', f.actor)
    if (f.member) q.set('member', f.member)
    if (f.category) q.set('category', f.category)
    if (f.players) q.set('players', '1')
    if (cursor) q.set('cursor', String(cursor))
    return q.toString()
}

const fmt = (iso: string) => new Date(iso).toLocaleString('zh-TW', { hour12: false, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })

export default function LogsPage() {
    return (
        <AdminOnly title="📜 操作紀錄">
            <Logs />
        </AdminOnly>
    )
}

function Logs() {
    const [filters, setFilters] = useState<Filters>(EMPTY_FILTERS)
    const [logs, setLogs] = useState<LogRow[] | null>(null)
    const [nextCursor, setNextCursor] = useState<number | null>(null)
    const [options, setOptions] = useState<Options | null>(null)
    const [retention, setRetention] = useState<Retention | null>(null)
    const [error, setError] = useState('')
    const [loadingMore, setLoadingMore] = useState(false)
    const [downloading, setDownloading] = useState(false)
    const [open, setOpen] = useState<Set<number>>(() => new Set())
    const [retryTick, setRetryTick] = useState(0)
    // 篩選或重試時遞增，忽略過期的「載入更多」或前一次篩選回應
    const loadId = useRef(0)

    // 篩選條件改變：重新載入第一頁（第一頁另外帶篩選選單與保留期限狀態）
    useEffect(() => {
        let ignore = false
        const id = ++loadId.current
        fetch(`/api/admin/logs?${queryOf(filters)}`)
            .then((res) => res.json())
            .then((data) => {
                if (ignore || id !== loadId.current) return
                if (!data.success) {
                    setError(data.error)
                    setLogs([])
                    setNextCursor(null)
                    return
                }
                setError('')
                setLogs(data.logs)
                setNextCursor(data.nextCursor)
                setOptions(data.options)
                setRetention(data.retention)
            })
            .catch((e) => {
                console.error(e)
                if (!ignore && id === loadId.current) {
                    setError('載入失敗，請確認網路狀態')
                    setLogs([])
                    setNextCursor(null)
                }
            })
        return () => {
            ignore = true
        }
    }, [filters, retryTick])

    const update = (patch: Partial<Filters>) => {
        loadId.current += 1
        setLogs(null)
        setNextCursor(null)
        setError('')
        setFilters((prev) => ({ ...prev, ...patch }))
    }

    const loadMore = async () => {
        if (!nextCursor || loadingMore) return
        setLoadingMore(true)
        const id = loadId.current
        try {
            const data = await (await fetch(`/api/admin/logs?${queryOf(filters, nextCursor)}`)).json()
            if (id !== loadId.current) return
            if (!data.success) {
                await notify(data.error, { title: '載入失敗' })
                return
            }
            setLogs((prev) => [...(prev ?? []), ...data.logs])
            setNextCursor(data.nextCursor)
        } catch (e) {
            console.error(e)
            if (id === loadId.current) await notify('載入失敗，請確認網路狀態', { title: '載入失敗' })
        } finally {
            if (id === loadId.current) setLoadingMore(false)
        }
    }

    // 下載 CSV：先抓回來再存檔，超過上限等錯誤才能用提示視窗顯示
    const download = async () => {
        setDownloading(true)
        try {
            const res = await fetch(`/api/admin/logs/export?${queryOf(filters)}`)
            if (!res.ok) {
                const data = await res.json().catch(() => null)
                await notify(data?.error ?? '下載失敗', { title: '下載失敗' })
                return
            }
            const name = res.headers.get('Content-Disposition')?.match(/filename="([^"]+)"/)?.[1] ?? 'audit-logs.csv'
            const url = URL.createObjectURL(await res.blob())
            const a = document.createElement('a')
            a.href = url
            a.download = name
            a.click()
            // 延後釋放，避免 iOS Safari 尚未開始下載就失效
            window.setTimeout(() => URL.revokeObjectURL(url), 10_000)
        } catch (e) {
            console.error(e)
            await notify('下載失敗，請確認網路狀態', { title: '下載失敗' })
        } finally {
            setDownloading(false)
        }
    }

    const toggle = (id: number) =>
        setOpen((prev) => {
            const next = new Set(prev)
            if (next.has(id)) next.delete(id)
            else next.add(id)
            return next
        })

    const field = 'text-xs border rounded-lg px-2 py-1.5 bg-white min-w-0'

    return (
        <main className="min-h-screen bg-gray-100 pb-12 text-gray-800">
            <AdminHeader title="📜 操作紀錄" subtitle="誰、什麼時候、在哪個卡盒做了什麼" backHref="/admin" />

            <div className="max-w-2xl mx-auto p-4 space-y-3">
                <SystemTabs />
                {retention && (
                    <div className="bg-white border border-slate-200 rounded-xl p-3 text-xs text-gray-600 space-y-1">
                        <p>
                            紀錄保留 <strong>{retention.days}</strong> 天，超過的每天自動清除
                            {retention.lastCleanup
                                ? `（上次清除：${fmt(retention.lastCleanup.at)}，刪除 ${retention.lastCleanup.deleted} 筆）`
                                : '（目前還沒有清除過）'}
                            。
                        </p>
                        <p className="text-[11px] text-gray-400">計算會用到的紀錄與下單紀錄不會清除：{retention.keepActions.join('、')}。</p>
                        {retention.expiringCount > 0 && (
                            <p className="text-amber-700 font-bold">
                                ⚠️ 有 {retention.expiringCount} 筆紀錄一個月內會被清除，需要的話請先下載（選「全部」並勾「包含群友的操作」可下載全部）。
                            </p>
                        )}
                    </div>
                )}

                {/* 篩選與下載 */}
                <div className="bg-white border border-slate-200 rounded-xl p-3 space-y-2">
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                        <select value={filters.box} onChange={(e) => update({ box: e.target.value })} aria-label="卡盒" className={field}>
                            <option value="">全部卡盒</option>
                            <option value="none">跟卡盒無關的</option>
                            {options?.boxes.map((b) => (
                                <option key={b.id} value={b.id}>
                                    {b.code} {b.name}
                                </option>
                            ))}
                        </select>
                        <select value={filters.actor} onChange={(e) => update({ actor: e.target.value })} aria-label="操作人" className={field}>
                            <option value="">全部操作人</option>
                            {options?.actors.map((a) => (
                                <option key={a.id} value={a.id}>
                                    {a.name}（{ROLE_NAMES[a.role] ?? a.role}
                                    {a.pastRole && `・曾任${ROLE_NAMES[a.pastRole] ?? a.pastRole}`}）
                                </option>
                            ))}
                        </select>
                        <select value={filters.member} onChange={(e) => update({ member: e.target.value })} aria-label="群友" className={field}>
                            <option value="">全部群友</option>
                            {options?.members.map((m) => (
                                <option key={m.id} value={m.id}>
                                    {m.name}
                                </option>
                            ))}
                        </select>
                        <select value={filters.category} onChange={(e) => update({ category: e.target.value })} aria-label="分類" className={field}>
                            <option value="">全部分類</option>
                            {options?.categories.map((c) => (
                                <option key={c.value} value={c.value}>
                                    {c.label}
                                </option>
                            ))}
                        </select>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                        <label className="flex items-center gap-1.5 text-xs text-gray-600">
                            <input
                                type="checkbox"
                                checked={filters.players || !!filters.member}
                                disabled={!!filters.member}
                                onChange={(e) => update({ players: e.target.checked })}
                            />
                            包含群友的操作（下單、結帳、申請退卡等）
                        </label>
                        <div className="flex items-center gap-2 shrink-0">
                            {(filters.box || filters.actor || filters.member || filters.category || filters.players) && (
                                <button
                                    type="button"
                                    onClick={() => update(EMPTY_FILTERS)}
                                    className="text-xs border border-slate-300 text-slate-600 px-2.5 py-1.5 rounded-lg font-bold bg-white"
                                >
                                    清除篩選
                                </button>
                            )}
                            <button
                                onClick={download}
                                disabled={downloading}
                                className="shrink-0 text-xs bg-slate-800 text-white px-3 py-1.5 rounded-lg font-bold disabled:opacity-40"
                            >
                                {downloading ? '下載中...' : '⬇️ 下載 CSV'}
                            </button>
                        </div>
                    </div>
                </div>

                {error && (
                    <div className="bg-red-50 border border-red-200 text-red-700 text-sm p-3 rounded-lg flex items-center justify-between gap-2">
                        <span>{error}</span>
                        <button
                            type="button"
                            onClick={() => {
                                setError('')
                                setLogs(null)
                                setRetryTick((t) => t + 1)
                            }}
                            className="shrink-0 bg-white border border-red-300 px-3 py-1 rounded text-xs font-bold"
                        >
                            重試
                        </button>
                    </div>
                )}

                <div className="bg-white rounded-xl shadow-sm border border-slate-200 divide-y">
                    {logs === null ? (
                        <p className="text-xs text-gray-400 text-center py-6">載入中...</p>
                    ) : logs.length === 0 ? (
                        <p className="text-xs text-gray-400 text-center py-6">沒有符合的紀錄。</p>
                    ) : (
                        logs.map((l) => (
                            <div key={l.id} className="px-3 py-2.5 text-xs space-y-1">
                                <div className="flex items-baseline justify-between gap-2">
                                    <span className="font-bold text-slate-800 min-w-0 break-words">{l.action}</span>
                                    <button onClick={() => toggle(l.id)} className="shrink-0 text-[11px] text-slate-500 underline px-1 py-0.5">
                                        {open.has(l.id) ? '收合' : '詳細'}
                                    </button>
                                </div>
                                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-gray-500">
                                    <span className="text-gray-400 tabular-nums">{fmt(l.createdAt)}</span>
                                    <span>
                                        {l.actorName}
                                        {l.actorRole && `（${ROLE_NAMES[l.actorRole] ?? l.actorRole}）`}
                                    </span>
                                </div>
                                {(l.box || l.targetName || l.summary) && (
                                    <div className="text-gray-600 break-words">
                                        {[l.box?.code, l.targetName].filter(Boolean).join('｜')}
                                        {(l.box || l.targetName) && l.summary && '　'}
                                        {l.summary}
                                    </div>
                                )}
                                {open.has(l.id) && (
                                    <pre className="bg-slate-50 rounded p-2 text-[10px] text-slate-600 whitespace-pre-wrap break-all">
                                        {`分類：${l.category}・代碼：${l.actionType}${l.box ? `\n卡盒：${l.box.code} ${l.box.name}` : ''}\n變更前：${JSON.stringify(l.beforeVal, null, 1) ?? '（無）'}\n變更後：${JSON.stringify(l.afterVal, null, 1) ?? '（無）'}`}
                                    </pre>
                                )}
                            </div>
                        ))
                    )}
                </div>

                {nextCursor && (
                    <button
                        onClick={loadMore}
                        disabled={loadingMore}
                        className="w-full text-sm bg-white border border-slate-200 rounded-xl py-2 text-slate-600 font-bold disabled:opacity-40"
                    >
                        {loadingMore ? '載入中...' : '載入更多'}
                    </button>
                )}
            </div>
        </main>
    )
}
