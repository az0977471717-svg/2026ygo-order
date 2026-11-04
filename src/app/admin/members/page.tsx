'use client'

import { useEffect, useState } from 'react'
import { loadMe, type Me } from '@/lib/me'
import AdminHeader from '../admin-header'

// 會員審核：玩家用 LINE 登入後出現在這裡，確認是群組成員再核准；只有已核准的會員能下單
// 預設只顯示待審核，其他狀態用分頁切換

const MEMBER_STATUS: Record<string, { label: string; className: string }> = {
    PENDING: { label: '待審核', className: 'bg-amber-100 text-amber-800' },
    APPROVED: { label: '已核准', className: 'bg-emerald-100 text-emerald-800' },
    DISABLED: { label: '已停用', className: 'bg-red-100 text-red-700' },
}
const TABS = ['PENDING', 'APPROVED', 'DISABLED'] as const

async function loadUsers(): Promise<{ users: any[]; error: string }> {
    try {
        const res = await fetch('/api/admin/users')
        const data = await res.json()
        return data.success ? { users: data.users, error: '' } : { users: [], error: data.error }
    } catch (e) {
        console.error(e)
        return { users: [], error: '載入失敗，請稍後再試' }
    }
}

export default function MembersPage() {
    const [me, setMe] = useState<Me | null>(null)
    const [users, setUsers] = useState<any[]>([])
    const [error, setError] = useState('')
    const [loading, setLoading] = useState(true)
    const [tab, setTab] = useState<(typeof TABS)[number] | null>(null)
    const [nicknameDrafts, setNicknameDrafts] = useState<Record<string, string>>({})

    useEffect(() => {
        let ignore = false
        Promise.all([loadMe(), loadUsers()]).then(([user, result]) => {
            if (ignore) return
            setMe(user)
            setUsers(result.users)
            setError(result.error)
            setLoading(false)
        })
        return () => {
            ignore = true
        }
    }, [])

    const updateMember = async (id: string, patch: { status?: string; groupNickname?: string }) => {
        try {
            const res = await fetch(`/api/admin/users/${id}`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(patch),
            })
            const data = await res.json()
            if (!data.success) {
                alert('更新失敗: ' + data.error)
                return
            }
            setUsers((prev) => prev.map((u) => (u.id === id ? data.user : u)))
            setNicknameDrafts((prev) => {
                const next = { ...prev }
                delete next[id]
                return next
            })
        } catch (e) {
            console.error(e)
            alert('更新請求失敗，請確認伺服器狀態')
        }
    }

    if (loading) return <div className="p-8 text-center text-gray-500">載入會員中...</div>

    const counts = Object.fromEntries(TABS.map((s) => [s, users.filter((u) => u.status === s).length]))
    // 沒選分頁時：有待審核就顯示待審核，否則顯示已核准
    const activeTab = tab ?? (counts.PENDING > 0 ? 'PENDING' : 'APPROVED')
    const list = users.filter((u) => u.status === activeTab)

    return (
        <main className="min-h-screen bg-gray-100 pb-12 text-gray-800">
            <AdminHeader title="👥 會員審核" subtitle="確認是群組成員再核准，只有已核准的會員能下單" backHref="/admin" />

            <div className="max-w-2xl mx-auto p-4 space-y-3">
                {error && <div className="bg-red-50 border border-red-200 text-red-700 text-sm p-3 rounded-lg">{error}</div>}

                <div className="flex gap-2">
                    {TABS.map((s) => (
                        <button
                            key={s}
                            onClick={() => setTab(s)}
                            className={`flex-1 text-xs py-2 rounded-lg font-bold border ${
                                activeTab === s ? 'bg-slate-800 text-white border-slate-800' : 'bg-white text-slate-700 border-slate-200'
                            }`}
                        >
                            {MEMBER_STATUS[s].label}
                            <span className={`ml-1 ${s === 'PENDING' && counts[s] > 0 && activeTab !== s ? 'text-red-600' : ''}`}>
                                ({counts[s]})
                            </span>
                        </button>
                    ))}
                </div>

                <div className="bg-white rounded-xl shadow-sm border border-slate-200 divide-y">
                    {list.length === 0 ? (
                        <p className="text-xs text-gray-400 text-center py-6">沒有{MEMBER_STATUS[activeTab].label}的會員。</p>
                    ) : (
                        list.map((u) => {
                            const draft = nicknameDrafts[u.id] ?? u.groupNickname ?? ''
                            return (
                                <div key={u.id} className="p-3 space-y-2">
                                    <div className="flex items-center justify-between gap-2">
                                        <div className="min-w-0">
                                            <span className="font-bold text-sm">{u.lineDisplayName}</span>
                                            {u.role === 'ADMIN' && <span className="ml-1 text-xs text-slate-500">（管理員）</span>}
                                            <div className="text-[10px] text-gray-400">登入於 {new Date(u.createdAt).toLocaleString()}</div>
                                        </div>
                                        <div className="flex gap-2 shrink-0">
                                            {u.status !== 'APPROVED' && (
                                                <button
                                                    onClick={() => updateMember(u.id, { status: 'APPROVED' })}
                                                    className="text-xs bg-emerald-600 text-white px-3 py-1 rounded font-bold"
                                                >
                                                    核准
                                                </button>
                                            )}
                                            {u.status !== 'DISABLED' && u.id !== me?.id && (
                                                <button
                                                    onClick={() => updateMember(u.id, { status: 'DISABLED' })}
                                                    className="text-xs bg-red-50 text-red-700 border border-red-200 px-3 py-1 rounded"
                                                >
                                                    停用
                                                </button>
                                            )}
                                        </div>
                                    </div>
                                    <div className="flex items-center gap-2">
                                        <input
                                            value={draft}
                                            onChange={(e) => setNicknameDrafts((prev) => ({ ...prev, [u.id]: e.target.value }))}
                                            placeholder="群組暱稱"
                                            aria-label={`${u.lineDisplayName} 的群組暱稱`}
                                            className="flex-1 min-w-0 text-xs border rounded px-2 py-1 bg-gray-50"
                                        />
                                        {nicknameDrafts[u.id] !== undefined && (
                                            <button
                                                onClick={() => updateMember(u.id, { groupNickname: draft })}
                                                className="text-xs bg-slate-200 px-2 py-1 rounded shrink-0"
                                            >
                                                儲存暱稱
                                            </button>
                                        )}
                                    </div>
                                </div>
                            )
                        })
                    )}
                </div>
            </div>
        </main>
    )
}
