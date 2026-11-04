'use client'

import { useEffect, useState } from 'react'

// 分卡清單頁的「分卡分組連結」（公布配卡後）
// 開盒當天幫忙分卡的人不用是管理員：切成幾組，每組一個免登入的唯讀連結，口頭說好誰分第幾組（#幾號～#幾號）
// 重新產生時舊連結全部失效；連結當天 23:59（台灣時間）失效，也可以提早停用

const MAX_GROUPS = 10

type Link = { groupNo: number; groupCount: number; token: string; firstNo: number; lastNo: number; memberCount: number; qty: number }
type State = { links: Link[]; stale: boolean; expiresAt: string | null }

async function copyText(text: string) {
    try {
        await navigator.clipboard.writeText(text)
        return true
    } catch {
        const el = document.createElement('textarea')
        el.value = text
        el.setAttribute('readonly', '')
        el.style.position = 'fixed'
        el.style.opacity = '0'
        document.body.appendChild(el)
        el.select()
        const ok = document.execCommand('copy')
        el.remove()
        return ok
    }
}

export default function PickLinks({ code, memberCount }: { code: string; memberCount: number }) {
    const [state, setState] = useState<State | null>(null)
    const [groups, setGroups] = useState('4')
    const [busy, setBusy] = useState(false)
    const [copied, setCopied] = useState<string | null>(null)
    const api = `/api/admin/boxes/${encodeURIComponent(code)}/pick-links`

    useEffect(() => {
        let ignore = false
        fetch(api)
            .then((res) => res.json())
            .then((d) => !ignore && d.success && setState({ links: d.links, stale: d.stale, expiresAt: d.expiresAt }))
            .catch(() => {})
        return () => {
            ignore = true
        }
    }, [api])

    const urlOf = (l: Link) => `${window.location.origin}/pick/${l.token}`

    const run = async (method: 'POST' | 'DELETE', confirmText: string) => {
        if (!confirm(confirmText)) return
        setBusy(true)
        try {
            const res = await fetch(api, {
                method,
                headers: { 'Content-Type': 'application/json' },
                body: method === 'POST' ? JSON.stringify({ groups: Number(groups) }) : undefined,
            })
            const d = await res.json()
            if (!d.success) {
                alert('失敗: ' + d.error)
                return
            }
            if (d.message) alert(d.message)
            setState(method === 'POST' ? { links: d.links, stale: d.stale, expiresAt: d.expiresAt } : { links: [], stale: false, expiresAt: null })
        } catch (e) {
            console.error(e)
            alert('請求失敗，請確認網路狀態')
        } finally {
            setBusy(false)
        }
    }

    const copy = async (l: Link) => {
        const text = `${code} 分卡第 ${l.groupNo} 組（#${l.firstNo}～#${l.lastNo}）：${urlOf(l)}`
        if (!(await copyText(text))) {
            alert(`複製失敗，請手動複製：\n${urlOf(l)}`)
            return
        }
        setCopied(l.token)
        window.setTimeout(() => setCopied((t) => (t === l.token ? null : t)), 1500)
    }

    const groupsNum = Number(groups)
    const groupsValid = Number.isInteger(groupsNum) && groupsNum >= 1 && groupsNum <= MAX_GROUPS
    const hasLinks = (state?.links.length ?? 0) > 0

    return (
        <section className="bg-white rounded-xl shadow-sm border border-slate-200 p-4 space-y-3">
            <h2 className="font-bold text-sm text-slate-700">👥 分卡分組連結</h2>
            <p className="text-[11px] text-gray-500">
                幫忙分卡的人不用登入：把 {memberCount} 位群友依下方編號切成幾組，每組一個唯讀連結，口頭說好誰分第幾組。
                連結當天 23:59 失效；重新產生時舊連結會全部失效。
            </p>

            {state?.stale && (
                <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2 py-1.5">
                    ⚠️ 產生連結後配卡有變動（例如重新公布、退卡遞補），編號或名單可能對不上，請重新產生。
                </p>
            )}

            {hasLinks && state && (
                <div className="border rounded-lg divide-y text-xs">
                    {state.links.map((l) => (
                        <div key={l.token} className="flex items-center gap-2 px-3 py-2">
                            <span className="font-bold shrink-0">第 {l.groupNo} 組</span>
                            <span className="flex-1 min-w-0 text-gray-600">
                                #{l.firstNo}～#{l.lastNo}・{l.memberCount} 位・{l.qty} 張
                            </span>
                            <a href={urlOf(l)} target="_blank" rel="noopener noreferrer" className="underline text-slate-600 shrink-0">
                                開啟
                            </a>
                            <button onClick={() => copy(l)} className="shrink-0 bg-slate-800 text-white px-2 py-1 rounded font-bold">
                                {copied === l.token ? '已複製' : '📋 複製'}
                            </button>
                        </div>
                    ))}
                    {state.expiresAt && (
                        <p className="px-3 py-1.5 text-[10px] text-gray-400">有效到 {new Date(state.expiresAt).toLocaleString()}</p>
                    )}
                </div>
            )}

            <div className="flex items-center gap-2 text-xs">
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
                                ? `確定重新切成 ${groupsNum} 組？目前的分卡連結會全部失效，要把新連結重新傳給大家。`
                                : `確定切成 ${groupsNum} 組並產生分卡連結？`
                        )
                    }
                    disabled={busy || !groupsValid || memberCount === 0}
                    className="flex-1 bg-slate-800 text-white py-2 rounded-lg font-bold disabled:opacity-40"
                >
                    {busy ? '處理中...' : hasLinks ? '🔄 重新產生' : '產生分卡連結'}
                </button>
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
