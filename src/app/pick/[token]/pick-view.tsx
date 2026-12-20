'use client'

import { useEffect, useRef, useState } from 'react'
import { useParams } from 'next/navigation'

// 分卡分組連結（免登入、唯讀）：開盒當天給幫忙分卡的人
// 只列這組群友（#編號 範圍）配到的卡；每位群友的卡依卡號排序，照桌上卡號排列一次拿完
// 管理員重新分組或停用後，這個連結就失效
// 勾選進度存在這支手機的 localStorage（不寫資料庫），方便現場追蹤分完哪幾位

type Item = { cardNumber: string; name: string; rarity: string; qty: number; pending: number }
type Member = { no: number; name: string; qty: number; items: Item[] }
type Data = {
    box: { code: string; name: string } | null
    groupNo: number
    groupCount: number
    firstNo: number
    lastNo: number
    expiresAt: string
    members: Member[]
}

const storageKey = (token: string) => `pick-done:${token}`

function readDone(token: string): number[] {
    try {
        const raw = localStorage.getItem(storageKey(token))
        if (!raw) return []
        const arr = JSON.parse(raw)
        return Array.isArray(arr) ? arr.filter((n): n is number => Number.isInteger(n)) : []
    } catch {
        return []
    }
}

function saveDone(token: string, nos: number[]) {
    try {
        if (nos.length === 0) localStorage.removeItem(storageKey(token))
        else localStorage.setItem(storageKey(token), JSON.stringify(nos))
    } catch {}
}

export default function PickView() {
    const { token } = useParams<{ token: string }>()
    const [data, setData] = useState<Data | null>(null)
    const [error, setError] = useState('')
    const [reloadKey, setReloadKey] = useState(0)
    const [doneNos, setDoneNos] = useState<number[]>(() => (typeof window === 'undefined' ? [] : readDone(token)))
    const [hideDone, setHideDone] = useState(false)
    // 換到另一組的連結（同一個畫面換 token）：改讀那一組的勾選，不沿用上一組的
    const [doneToken, setDoneToken] = useState(token)
    if (doneToken !== token) {
        setDoneToken(token)
        setDoneNos(readDone(token))
    }

    useEffect(() => {
        let ignore = false
        fetch(`/api/pick/${encodeURIComponent(token)}`, { cache: 'no-store' })
            .then((res) => res.json())
            .then((d) => {
                if (ignore) return
                if (d.success) setData(d)
                else setError(d.error)
            })
            .catch(() => !ignore && setError('載入失敗，請確認網路狀態後再試一次'))
        return () => {
            ignore = true
        }
    }, [token, reloadKey])

    // 剛勾完成的那一位：底部浮出 4 秒「復原」（誤觸時一鍵改回；開著隱藏已完成時那一列會馬上消失）
    // 記下是哪一組（token）的：4 秒內換到別組連結時不顯示、也不會復原到別組
    const [undoState, setUndo] = useState<{ token: string; no: number; name: string } | null>(null)
    const undo = undoState?.token === token ? undoState : null
    const undoTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
    useEffect(() => () => {
        if (undoTimer.current) clearTimeout(undoTimer.current)
    }, [])
    const setDone = (no: number, done: boolean) =>
        setDoneNos((prev) => {
            const next = done ? (prev.includes(no) ? prev : [...prev, no]) : prev.filter((x) => x !== no)
            saveDone(token, next)
            return next
        })
    const toggleDone = (m: { no: number; name: string }) => {
        const nowDone = !doneNos.includes(m.no)
        setDone(m.no, nowDone)
        if (undoTimer.current) clearTimeout(undoTimer.current)
        if (nowDone) {
            setUndo({ token, no: m.no, name: m.name })
            undoTimer.current = setTimeout(() => setUndo(null), 4000)
        } else setUndo(null)
    }
    const undoDone = () => {
        if (!undo) return
        setDone(undo.no, false)
        if (undoTimer.current) clearTimeout(undoTimer.current)
        setUndo(null)
    }

    if (error) {
        return (
            <main className="min-h-screen flex items-center justify-center bg-gray-100 p-6">
                <div className="text-center space-y-3">
                    <p className="text-sm text-gray-600">{error}</p>
                    <button
                        type="button"
                        onClick={() => {
                            setError('')
                            setReloadKey((k) => k + 1)
                        }}
                        className="text-sm bg-white border border-gray-300 px-4 py-2 rounded-lg font-bold text-gray-700"
                    >
                        重新載入
                    </button>
                </div>
            </main>
        )
    }
    if (!data) return <div className="p-8 text-center text-gray-500">載入分卡清單中...</div>

    const totalQty = data.members.reduce((sum, m) => sum + m.qty, 0)
    const doneSet = new Set(doneNos)
    const doneCount = data.members.filter((m) => doneSet.has(m.no)).length
    const shownMembers = hideDone ? data.members.filter((m) => !doneSet.has(m.no)) : data.members
    const percent = data.members.length > 0 ? Math.round((doneCount / data.members.length) * 100) : 0

    return (
        <main className="min-h-screen bg-gray-100 pb-24 text-gray-800">
            <header className="bg-slate-800 text-white p-4 shadow-md sticky top-0 z-10 typing-static">
                <h1 className="text-lg font-bold">
                    📋 {data.box?.code} 第 {data.groupNo} 組
                    <span className="text-sm font-normal text-slate-300">（共 {data.groupCount} 組）</span>
                </h1>
                <p className="text-xs text-slate-300">
                    第 {data.firstNo}～{data.lastNo} 號・{data.members.length} 位・{totalQty} 張・有效到{' '}
                    {new Date(data.expiresAt).toLocaleString('zh-TW', {
                        hour12: false,
                        month: '2-digit',
                        day: '2-digit',
                        hour: '2-digit',
                        minute: '2-digit',
                    })}
                </p>
            </header>

            <div className="max-w-2xl mx-auto p-4 space-y-3">
                {/* 本機分卡進度條（存在這支手機，方便現場追蹤不漏分） */}
                {data.members.length > 0 && (
                    <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-3 space-y-2">
                        <div className="flex items-center justify-between gap-2 text-xs">
                            <span className="font-bold text-slate-700">
                                已分好 <strong className="text-emerald-700">{doneCount}</strong> / {data.members.length} 位（{percent}%）
                            </span>
                            <label className="flex items-center gap-1.5 text-slate-600 cursor-pointer select-none">
                                <input
                                    type="checkbox"
                                    checked={hideDone}
                                    onChange={(e) => setHideDone(e.target.checked)}
                                    className="w-4 h-4 accent-emerald-600"
                                />
                                <span>隱藏已完成</span>
                            </label>
                        </div>
                        <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                            <div className="h-full bg-emerald-600 transition-all" style={{ width: `${percent}%` }} />
                        </div>
                    </div>
                )}

                <p className="text-[11px] text-gray-500 px-1">
                    每位群友的卡依卡號排序，同一張卡合併成「× 張數」；勾選進度只記在這支手機。<span className="text-amber-700">↩ 退卡審核中</span>的卡先不要給，問店長。
                </p>
                {data.members.length === 0 ? (
                    <p className="text-xs text-gray-400 text-center py-6">這組目前沒有要分的卡。</p>
                ) : shownMembers.length === 0 ? (
                    <p className="text-sm text-emerald-700 font-bold text-center py-8">🎉 這組 {data.members.length} 位都分完了！</p>
                ) : (
                    shownMembers.map((m) => {
                        const done = doneSet.has(m.no)
                        return (
                            <section
                                key={m.no}
                                className={`bg-white rounded-xl shadow-sm border transition-opacity ${
                                    done ? 'border-emerald-200 opacity-60' : 'border-slate-200'
                                }`}
                            >
                                <label className="flex items-center justify-between gap-2 px-3.5 py-2.5 border-b cursor-pointer select-none">
                                    <span className="flex items-center gap-2 min-w-0">
                                        <input
                                            type="checkbox"
                                            checked={done}
                                            onChange={() => toggleDone(m)}
                                            aria-label={`標記第 ${m.no} 號 ${m.name} 已分完`}
                                            className="w-5 h-5 shrink-0 accent-emerald-600"
                                        />
                                        <span className="shrink-0 bg-blue-600 text-white text-xs font-black px-1.5 py-0.5 rounded">
                                            第 {m.no} 號
                                        </span>
                                        <span className={`font-bold truncate ${done ? 'line-through text-gray-400' : ''}`}>{m.name}</span>
                                    </span>
                                    <span className="text-xs text-gray-500 shrink-0">
                                        <strong className="text-emerald-700 text-base">{m.qty}</strong> 張
                                    </span>
                                </label>
                                <div className="divide-y divide-gray-100 text-sm">
                                    {m.items.map((i) => (
                                        <div key={`${i.cardNumber}-${i.rarity}`} className="px-3.5 py-2 space-y-0.5">
                                            <div className="flex items-center justify-between gap-2">
                                                <div className="flex items-center gap-1.5 min-w-0">
                                                    <span className="text-xs font-mono text-gray-500 truncate">{i.cardNumber}</span>
                                                    <span className="shrink-0 text-xs font-bold bg-indigo-50 text-indigo-700 px-1.5 rounded">
                                                        {i.rarity}
                                                    </span>
                                                    {i.pending > 0 && <span className="shrink-0 text-amber-700 text-xs">↩{i.pending}</span>}
                                                </div>
                                                <span className="shrink-0 font-bold text-emerald-700">× {i.qty}</span>
                                            </div>
                                            <div className="text-sm text-gray-800 leading-snug">{i.name}</div>
                                        </div>
                                    ))}
                                </div>
                            </section>
                        )
                    })
                )}
            </div>
            {undo && (
                <div
                    role="status"
                    className="fixed inset-x-3 bottom-[max(1rem,env(safe-area-inset-bottom))] z-30 max-w-md mx-auto bg-slate-800 text-white rounded-xl shadow-lg pl-4 pr-2 py-2 flex items-center justify-between gap-2 text-sm"
                >
                    <span className="min-w-0 truncate">
                        ✓ #{undo.no} {undo.name} 已完成
                    </span>
                    <button type="button" onClick={undoDone} className="shrink-0 min-h-9 px-3 font-bold text-emerald-300 underline">
                        復原
                    </button>
                </div>
            )}
        </main>
    )
}
