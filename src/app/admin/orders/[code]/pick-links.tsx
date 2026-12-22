'use client'

import { useEffect, useState } from 'react'
import { ask, notify } from '@/app/_components/dialog'
import { copyText } from '@/lib/core/clipboard'

// 分卡清單頁的「分卡分組連結」（公布配卡後）
// 開盒當天幫忙分卡的人不用是管理員：依人數切成幾組，每組一個免登入的唯讀連結，口頭說好誰分第幾組（#幾號～#幾號）
// - 產生後編號固定；之後才有的卡（買剩卡、代加、退卡遞補給組外的人）列在「後來加的」，各組分完最後再拿
// - 重新產生時舊連結全部失效；連結當天 23:59（台灣時間）失效，也可以提早停用

const MAX_GROUPS = 10

type Link = { groupNo: number; groupCount: number; token: string; firstNo: number; lastNo: number; memberCount: number; qty: number }
type LateItem = { cardNumber: string; name: string; rarity: string; qty: number; pending: number }
type Late = { id: string; no: number; name: string; qty: number; isNew: boolean; items: LateItem[] }
type State = { links: Link[]; late: Late[]; expiresAt: string | null; numbers: Record<string, number> | null }

export default function PickLinks({
    code,
    memberCount,
    refreshKey,
    onNumbers,
    archived = false,
}: {
    code: string
    memberCount: number
    archived?: boolean // 已封存：不能再產生（後端也會擋），已產生的連結照常可用、可停用
    refreshKey: number // 代加現貨、取消後重新載入
    onNumbers: (numbers: Record<string, number> | null) => void // 固定的編號，給分卡清單顯示
}) {
    const [state, setState] = useState<State | null>(null)
    const [loadError, setLoadError] = useState('')
    const [retryTick, setRetryTick] = useState(0)
    const [groups, setGroups] = useState('4')
    const [busy, setBusy] = useState(false)
    const [copied, setCopied] = useState<string | null>(null)
    const api = `/api/admin/boxes/${encodeURIComponent(code)}/pick-links`

    const apply = (d: State) => {
        setLoadError('')
        setState(d)
        onNumbers(d.numbers)
    }

    useEffect(() => {
        let ignore = false
        fetch(api)
            .then((res) => res.json())
            .then((d) => {
                if (ignore) return
                if (d.success) {
                    setLoadError('')
                    setState(d)
                    onNumbers(d.numbers)
                } else {
                    setLoadError(d.error || '載入分組連結失敗')
                }
            })
            .catch(() => {
                if (!ignore) setLoadError('載入分組連結失敗，請確認網路狀態')
            })
        return () => {
            ignore = true
        }
    }, [api, refreshKey, retryTick, onNumbers])

    const urlOf = (l: Link) => `${window.location.origin}/pick/${l.token}`

    const run = async (method: 'POST' | 'DELETE', confirmText: string) => {
        if (!(await ask(confirmText, { title: method === 'DELETE' ? '停用分組連結' : '產生分組連結', danger: method === 'DELETE' }))) return
        setBusy(true)
        try {
            const res = await fetch(api, {
                method,
                headers: { 'Content-Type': 'application/json' },
                body: method === 'POST' ? JSON.stringify({ groups: Number(groups) }) : undefined,
            })
            const d = await res.json()
            if (!d.success) {
                await notify('失敗: ' + d.error, { title: '操作失敗' })
                return
            }
            if (d.message) await notify(d.message)
            apply(method === 'POST' ? d : { links: [], late: [], expiresAt: null, numbers: null })
        } catch (e) {
            console.error(e)
            await notify('請求失敗，請確認網路狀態', { title: '操作失敗' })
        } finally {
            setBusy(false)
        }
    }

    const copy = async (l: Link) => {
        const text = `${code} 分卡第 ${l.groupNo} 組（#${l.firstNo}～#${l.lastNo}）：${urlOf(l)}`
        if (!(await copyText(text))) {
            await notify(`複製失敗，請手動複製：\n${urlOf(l)}`, { title: '複製失敗' })
            return
        }
        setCopied(l.token)
        window.setTimeout(() => setCopied((t) => (t === l.token ? null : t)), 1500)
    }

    const groupsNum = Number(groups)
    const groupsValid = Number.isInteger(groupsNum) && groupsNum >= 1 && groupsNum <= MAX_GROUPS
    const hasLinks = (state?.links.length ?? 0) > 0
    const lateQty = state?.late.reduce((sum, m) => sum + m.qty, 0) ?? 0

    return (
        <section className="bg-white rounded-xl shadow-sm border border-slate-200 p-4 space-y-3">
            <h2 className="font-bold text-sm text-slate-700">👥 分卡分組連結</h2>
            <p className="text-[11px] text-gray-500">
                幫忙分卡的人不用登入：把 {memberCount} 位群友依編號平均切成幾組，每組一個唯讀連結，口頭說好誰分第幾組。
                產生後編號固定；之後才買的現貨列在「後來加的」，最後再拿。連結當天 23:59 失效，重新產生時舊連結會全部失效。
            </p>

            {loadError && (
                <div className="flex items-center justify-between gap-2 text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                    <span>{loadError}</span>
                    <button
                        type="button"
                        onClick={() => {
                            setLoadError('')
                            setRetryTick((t) => t + 1)
                        }}
                        className="shrink-0 bg-white border border-red-300 px-2.5 py-1 rounded font-bold"
                    >
                        重試
                    </button>
                </div>
            )}

            {hasLinks && state && (
                <div className="border rounded-lg divide-y text-xs">
                    {state.links.map((l) => (
                        <div key={l.token} className="flex items-center gap-2 px-3 py-2">
                            <span className="font-bold shrink-0">第 {l.groupNo} 組</span>
                            <span className="flex-1 min-w-0 text-gray-600">
                                #{l.firstNo}～#{l.lastNo}・{l.memberCount} 位・{l.qty} 張
                            </span>
                            <a
                                href={urlOf(l)}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="shrink-0 border border-slate-200 rounded px-2.5 py-1.5 text-slate-600 font-bold hover:bg-slate-50"
                            >
                                開啟
                            </a>
                            <button onClick={() => copy(l)} className="shrink-0 bg-slate-800 text-white px-2.5 py-1.5 rounded font-bold">
                                {copied === l.token ? '已複製' : '📋 複製'}
                            </button>
                        </div>
                    ))}
                    {state.expiresAt && (
                        <p className="px-3 py-1.5 text-[10px] text-gray-400">有效到 {new Date(state.expiresAt).toLocaleString()}</p>
                    )}
                </div>
            )}

            {/* 後來加的：產生連結後才有的卡，各組分完最後再拿 */}
            {hasLinks && state && state.late.length > 0 && (
                <div className="border border-amber-200 bg-amber-50 rounded-lg text-xs">
                    <p className="px-3 py-2 font-bold text-amber-900">
                        🕐 後來加的（{state.late.length} 位・{lateQty} 張）：各組分完後最後再拿
                    </p>
                    <div className="divide-y divide-amber-100 border-t border-amber-200">
                        {state.late.map((m) => (
                            <div key={m.id} className="px-3 py-2 space-y-1">
                                <div className="flex items-center justify-between gap-2">
                                    <span className="font-bold min-w-0 truncate">
                                        <span className="text-blue-700 font-black mr-1.5">#{m.no}</span>
                                        {m.name}
                                        {m.isNew && <span className="ml-1.5 text-[10px] font-normal text-amber-800">（新）</span>}
                                    </span>
                                    <span className="shrink-0 text-gray-600">+{m.qty} 張</span>
                                </div>
                                {m.items.map((i) => (
                                    <div key={`${i.cardNumber}-${i.rarity}`} className="flex items-center gap-2 text-gray-700">
                                        <span className="w-24 shrink-0 text-gray-500">{i.cardNumber}</span>
                                        <span className="flex-1 min-w-0 truncate">
                                            {i.name}
                                            {i.pending > 0 && <span className="ml-1 text-amber-700">↩{i.pending}</span>}
                                        </span>
                                        <span className="shrink-0 bg-white px-1.5 rounded">{i.rarity}</span>
                                        <span className="shrink-0 w-8 text-right font-bold">× {i.qty}</span>
                                    </div>
                                ))}
                            </div>
                        ))}
                    </div>
                </div>
            )}

            <div className="flex items-center gap-2 text-xs">
                {archived ? (
                    <p className="flex-1 text-gray-500">這盒已封存，不能再產生分卡連結；已產生的連結照常可用。</p>
                ) : (
                <>
                <label className="flex items-center gap-1 text-gray-600 shrink-0">
                    切成
                    <input
                        type="number"
                        inputMode="numeric"
                        min={1}
                        max={MAX_GROUPS}
                        value={groups}
                        onChange={(e) => setGroups(e.target.value)}
                        aria-label="分卡組數"
                        className="w-14 text-center border rounded px-1 py-1 bg-gray-50"
                    />
                    組
                </label>
                <button
                    onClick={() =>
                        run(
                            'POST',
                            hasLinks
                                ? `確定重新切成 ${groupsNum} 組？目前的分卡連結會全部失效、編號重新排，要把新連結重新傳給大家。`
                                : `確定切成 ${groupsNum} 組並產生分卡連結？`
                        )
                    }
                    disabled={busy || !groupsValid || memberCount === 0}
                    className="flex-1 bg-slate-800 text-white py-2 rounded-lg font-bold disabled:opacity-40"
                >
                    {busy ? '處理中...' : hasLinks ? '🔄 重新產生' : '產生分卡連結'}
                </button>
                </>
                )}
                {hasLinks && (
                    <button
                        onClick={() => run('DELETE', '確定停用全部分卡連結？拿到連結的人就看不到了。')}
                        disabled={busy}
                        className="shrink-0 border border-red-200 text-red-700 bg-red-50 px-3 py-2 rounded-lg disabled:opacity-40"
                    >
                        停用
                    </button>
                )}
            </div>
        </section>
    )
}
