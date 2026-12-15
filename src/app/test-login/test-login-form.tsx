'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'

// 測試登入表單：選身分（群友 / 管理員）並輸入暱稱，同暱稱 + 身分就是同一個帳號
// 最近用過的帳號記在這台裝置的瀏覽器，下次一鍵登入

type TestRole = 'ADMIN' | 'ASSISTANT' | 'PLAYER'
type Recent = { nickname: string; role: TestRole }
const ROLE_ICON: Record<TestRole, string> = { ADMIN: '⚙️', ASSISTANT: '🧰', PLAYER: '🃏' }
const ROLE_NAME: Record<TestRole, string> = { ADMIN: '管理員', ASSISTANT: '助手', PLAYER: '群友' }
const RECENT_KEY = 'test-login-recent'

function readRecent(): Recent[] {
    try {
        return JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]')
    } catch {
        return []
    }
}

function saveRecent(item: Recent) {
    try {
        const list = [item, ...readRecent().filter((r) => !(r.nickname === item.nickname && r.role === item.role))].slice(0, 6)
        localStorage.setItem(RECENT_KEY, JSON.stringify(list))
    } catch {
        // 無痕模式等無法儲存時，只是下次要重打
    }
}

export default function TestLoginForm({ passcodeRequired }: { passcodeRequired: boolean }) {
    const [nickname, setNickname] = useState('')
    const [role, setRole] = useState<TestRole>('PLAYER')
    const [status, setStatus] = useState<'APPROVED' | 'PENDING'>('APPROVED')
    const [passcode, setPasscode] = useState('')
    const [showPasscode, setShowPasscode] = useState(false)
    const [recent, setRecent] = useState<Recent[]>([])
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState('')

    useEffect(() => {
        let ignore = false
        Promise.resolve(readRecent()).then((list) => {
            if (!ignore) setRecent(list)
        })
        return () => {
            ignore = true
        }
    }, [])

    const login = async (item: Recent & { status?: string }) => {
        setBusy(true)
        setError('')
        try {
            const res = await fetch('/api/auth/test-login', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ ...item, passcode }),
            })
            const data = await res.json()
            if (!data.success) {
                setError(data.error)
                return
            }
            saveRecent({ nickname: item.nickname, role: item.role })
            // 整頁導向，讓各頁重新讀取登入狀態；若有站內 ?next= 優先導回原頁
            const rawNext = new URLSearchParams(window.location.search).get('next')
            const safeNext =
                rawNext && rawNext.startsWith('/') && !rawNext.startsWith('//') && !rawNext.startsWith('/api/') ? rawNext : null
            window.location.assign(safeNext ?? (item.role === 'PLAYER' ? '/' : '/admin'))
        } catch (e) {
            console.error(e)
            setError('登入失敗，請確認網路狀態')
        } finally {
            setBusy(false)
        }
    }

    const field = 'w-full text-sm border rounded-lg px-3 py-2 bg-gray-50'
    const choice = (on: boolean) =>
        `flex-1 py-2 rounded-lg border text-sm font-bold ${on ? 'bg-slate-800 text-white border-slate-800' : 'bg-white text-gray-700 border-gray-300'}`

    return (
        <main className="min-h-screen bg-gray-100 text-gray-800">
            <header className="bg-amber-500 text-white p-4 shadow-md">
                <h1 className="text-lg font-bold">🧪 測試登入</h1>
                <p className="text-xs text-white/90">這是測試版本，資料不是正式的，可以放心操作</p>
            </header>

            <div className="max-w-md mx-auto p-4 space-y-4">
                {recent.length > 0 && (
                    <section className="bg-white p-4 rounded-xl shadow-sm space-y-2">
                        <h2 className="text-sm font-bold text-gray-700">最近用過的帳號</h2>
                        <div className="flex flex-wrap gap-2">
                            {recent.map((r) => (
                                <button
                                    key={`${r.role}-${r.nickname}`}
                                    onClick={() => login(r)}
                                    disabled={busy || (passcodeRequired && !passcode)}
                                    className="text-sm border rounded-full px-3 py-1 bg-gray-50 disabled:opacity-40"
                                >
                                    {ROLE_ICON[r.role] ?? '🃏'} {r.nickname}
                                </button>
                            ))}
                        </div>
                        {passcodeRequired && !passcode && <p className="text-[11px] text-gray-400">請先在下方輸入通行碼。</p>}
                    </section>
                )}

                <form
                    onSubmit={(e) => {
                        e.preventDefault()
                        if (busy || !nickname.trim() || (passcodeRequired && !passcode)) return
                        void login({ nickname: nickname.trim(), role, status })
                    }}
                    className="bg-white p-4 rounded-xl shadow-sm space-y-3"
                >
                    <div className="space-y-1">
                        <span className="text-xs text-gray-600">身分</span>
                        <div className="flex gap-2">
                            <button type="button" onClick={() => setRole('PLAYER')} className={choice(role === 'PLAYER')}>
                                🃏 群友
                            </button>
                            <button type="button" onClick={() => setRole('ASSISTANT')} className={choice(role === 'ASSISTANT')}>
                                🧰 助手
                            </button>
                            <button type="button" onClick={() => setRole('ADMIN')} className={choice(role === 'ADMIN')}>
                                ⚙️ 管理員
                            </button>
                        </div>
                    </div>

                    <label className="block space-y-1 text-xs text-gray-600">
                        <span>暱稱（同暱稱 + 身分就是同一個帳號）</span>
                        <input
                            value={nickname}
                            onChange={(e) => setNickname(e.target.value)}
                            placeholder="例：小明"
                            maxLength={20}
                            className={field}
                        />
                    </label>

                    {role === 'PLAYER' && (
                        <div className="space-y-1">
                            <span className="text-xs text-gray-600">新帳號的狀態（只在第一次建立時套用）</span>
                            <div className="flex gap-2">
                                <button type="button" onClick={() => setStatus('APPROVED')} className={choice(status === 'APPROVED')}>
                                    已核准（直接下單）
                                </button>
                                <button type="button" onClick={() => setStatus('PENDING')} className={choice(status === 'PENDING')}>
                                    待審核
                                </button>
                            </div>
                            {status === 'PENDING' && (
                                <p className="text-[11px] text-gray-500">用來測試「管理員審核會員」：請管理員到會員審核核准後才能下單。</p>
                            )}
                        </div>
                    )}

                    {passcodeRequired && (
                        <div className="space-y-1 text-xs text-gray-600">
                            <label htmlFor="test-login-passcode">通行碼（請向管理員索取）</label>
                            {/* 右側按鈕切換顯示 / 隱藏輸入的通行碼，方便確認有沒有打錯 */}
                            <div className="relative">
                                <input
                                    id="test-login-passcode"
                                    type={showPasscode ? 'text' : 'password'}
                                    value={passcode}
                                    onChange={(e) => setPasscode(e.target.value)}
                                    autoComplete="off"
                                    autoCapitalize="off"
                                    spellCheck={false}
                                    className={`${field} pr-16`}
                                />
                                <button
                                    type="button"
                                    onClick={() => setShowPasscode((v) => !v)}
                                    aria-pressed={showPasscode}
                                    aria-label={showPasscode ? '隱藏通行碼' : '顯示通行碼'}
                                    className="absolute inset-y-0 right-0 px-3 text-xs text-gray-600 font-bold"
                                >
                                    {showPasscode ? '🙈 隱藏' : '👁 顯示'}
                                </button>
                            </div>
                        </div>
                    )}

                    {error && <p className="text-sm text-red-600">{error}</p>}

                    <button
                        type="submit"
                        disabled={busy || !nickname.trim() || (passcodeRequired && !passcode)}
                        className="w-full bg-amber-500 text-white py-2.5 rounded-lg font-bold disabled:opacity-40"
                    >
                        {busy ? '登入中...' : `以${ROLE_NAME[role]}「${nickname.trim() || '…'}」登入`}
                    </button>
                </form>

                <p className="text-center text-xs text-gray-400">
                    <Link href="/" className="underline">
                        先逛逛大廳
                    </Link>
                </p>
            </div>
        </main>
    )
}
