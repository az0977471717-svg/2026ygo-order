'use client'

import { useEffect, useState } from 'react'
import { loadMe, type Me } from '@/lib/core/me'
import AdminHeader from '@/app/admin/_components/admin-header'

// 會員審核：玩家用 LINE 登入後出現在這裡，確認是群組成員再核准；只有已核准的會員能下單
// 預設只顯示待審核，其他狀態用分頁切換
// 刪除與清除個資：
// - 沒下過單：「刪除」整筆刪除（有後台操作紀錄的帳號不能刪除，只能停用：紀錄只存 id，刪了就查不到是誰做的）
// - 下過單：「清除個資」，名稱改為已刪除會員 #編號、保留訂單與帳務（卡盒都結團、帳都結清後才能清除）
//   只給本人要求刪除資料時用；一般退群用「停用」，帳務上才看得到是誰
// - 搜尋：依 LINE 名稱或群組暱稱篩選；已停用分頁裡，已清除個資的帳號預設收合
// - 批次清除：一次刪除待審核超過一段時間、沒下過單的帳號
// 管理員：可「取消管理員」改回一般會員（控制管理員人數），取消後再照一般會員停用；不能刪除或清除管理員
// 寫在環境變數 ADMIN_LINE_USER_IDS 的管理員每次登入會自動恢復，要先從環境變數移除

const MEMBER_STATUS: Record<string, { label: string; className: string }> = {
    PENDING: { label: '待審核', className: 'bg-amber-100 text-amber-800' },
    APPROVED: { label: '已核准', className: 'bg-emerald-100 text-emerald-800' },
    DISABLED: { label: '已停用', className: 'bg-red-100 text-red-700' },
}
const TABS = ['PENDING', 'APPROVED', 'DISABLED'] as const

type UsersResult = { users: any[]; cleanupDays: number; cleanupCount: number; error: string }

async function loadUsers(): Promise<UsersResult> {
    try {
        const res = await fetch('/api/admin/users')
        const data = await res.json()
        return data.success
            ? { users: data.users, cleanupDays: data.cleanupDays, cleanupCount: data.cleanupCount, error: '' }
            : { users: [], cleanupDays: 0, cleanupCount: 0, error: data.error }
    } catch (e) {
        console.error(e)
        return { users: [], cleanupDays: 0, cleanupCount: 0, error: '載入失敗，請稍後再試' }
    }
}

export default function MembersPage() {
    const [me, setMe] = useState<Me | null>(null)
    const [users, setUsers] = useState<any[]>([])
    const [error, setError] = useState('')
    const [loading, setLoading] = useState(true)
    const [tab, setTab] = useState<(typeof TABS)[number] | null>(null)
    const [nicknameDrafts, setNicknameDrafts] = useState<Record<string, string>>({})
    const [cleanupDays, setCleanupDays] = useState(0)
    // 批次清除的對象數量（伺服器依「待審核超過 cleanupDays 天、沒下過單」算好）
    const [staleCount, setStaleCount] = useState(0)
    const [busy, setBusy] = useState(false)
    // 搜尋（LINE 名稱或群組暱稱）；已清除個資的帳號預設收合
    const [query, setQuery] = useState('')
    const [showAnonymized, setShowAnonymized] = useState(false)

    const applyUsers = (result: UsersResult) => {
        setUsers(result.users)
        setCleanupDays(result.cleanupDays)
        setStaleCount(result.cleanupCount)
        setError(result.error)
    }

    useEffect(() => {
        let ignore = false
        Promise.all([loadMe(), loadUsers()]).then(([user, result]) => {
            if (ignore) return
            setMe(user)
            applyUsers(result)
            setLoading(false)
        })
        return () => {
            ignore = true
        }
    }, [])

    // 刪除 / 清除個資 / 批次清除：確認後呼叫 API，成功後重新載入清單
    const runAction = async (confirmText: string, url: string, method: 'POST' | 'DELETE', failLabel: string) => {
        if (!confirm(confirmText)) return
        setBusy(true)
        try {
            const res = await fetch(url, { method })
            const data = await res.json()
            if (!data.success) {
                alert(`${failLabel}: ${data.error}`)
                return
            }
            if (data.message) alert(data.message)
            applyUsers(await loadUsers())
        } catch (e) {
            console.error(e)
            alert(`${failLabel}，請確認網路狀態`)
        } finally {
            setBusy(false)
        }
    }

    const deleteMember = (u: any) =>
        runAction(
            `確定刪除「${u.groupNickname || u.lineDisplayName}」？\n這位會員沒有下過單，帳號會整筆刪除。對方之後再登入會重新從待審核開始。`,
            `/api/admin/users/${u.id}`,
            'DELETE',
            '刪除失敗'
        )

    const anonymizeMember = (u: any) =>
        runAction(
            `確定清除「${u.groupNickname || u.lineDisplayName}」的個資？\n\n` +
                `⚠️ 只在本人要求刪除資料時使用。一般退群、不再參加請改用「停用」，帳務上才看得到是誰。\n\n` +
                `清除後：\n` +
                `・名稱改為「已刪除會員 #編號」，清掉暱稱與 LINE 帳號，帳號停用\n` +
                `・訂單與帳務紀錄保留，但財務、分卡清單、定價與費用都將看不出是誰訂購的\n` +
                `・無法復原，對方之後再登入會建立全新的帳號`,
            `/api/admin/users/${u.id}/anonymize`,
            'POST',
            '清除個資失敗'
        )

    const demoteAdmin = async (u: { id: string; lineDisplayName: string; groupNickname: string | null }) => {
        if (!confirm(`確定取消「${u.groupNickname || u.lineDisplayName}」的管理員身分？\n取消後會變成一般會員，不能再進後台。`)) return
        await updateMember(u.id, { role: 'PLAYER' })
    }

    const updateMember = async (id: string, patch: { status?: string; groupNickname?: string; role?: 'PLAYER' }) => {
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
            // 保留清單才有的欄位（下單數、是否已清除個資）
            setUsers((prev) => prev.map((u) => (u.id === id ? { ...u, ...data.user } : u)))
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
    const keyword = query.trim().toLowerCase()
    const matches = (u: any) =>
        !keyword ||
        u.lineDisplayName.toLowerCase().includes(keyword) ||
        (u.groupNickname ?? '').toLowerCase().includes(keyword)
    const tabUsers = users.filter((u) => u.status === activeTab && matches(u))
    // 一般會員照常列出；已清除個資的帳號（只會在已停用分頁）另外收在下方
    const list = tabUsers.filter((u) => !u.anonymized)
    const anonymizedList = tabUsers.filter((u) => u.anonymized)

    return (
        <main className="min-h-screen bg-gray-100 pb-12 text-gray-800">
            <AdminHeader title="👥 會員審核" subtitle="確認是群組成員再核准，只有已核准的會員能下單" backHref="/admin" />

            <div className="max-w-2xl mx-auto p-4 space-y-3">
                {error && <div className="bg-red-50 border border-red-200 text-red-700 text-sm p-3 rounded-lg">{error}</div>}

                {/* 批次清除久未審核、沒下過單的帳號 */}
                {cleanupDays > 0 && (
                    <div className="flex items-center justify-between gap-2 bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs text-gray-600">
                        <span>
                            待審核超過 {cleanupDays} 天、沒下過單的帳號：<strong className="text-gray-800">{staleCount}</strong> 個
                        </span>
                        <button
                            onClick={() =>
                                runAction(
                                    `確定刪除 ${staleCount} 個待審核超過 ${cleanupDays} 天、沒下過單的帳號？\n對方之後再登入會重新從待審核開始。`,
                                    '/api/admin/users/cleanup',
                                    'POST',
                                    '批次清除失敗'
                                )
                            }
                            disabled={busy || staleCount === 0}
                            className="shrink-0 bg-slate-800 text-white px-3 py-1.5 rounded-lg font-bold disabled:opacity-40"
                        >
                            🧹 批次清除
                        </button>
                    </div>
                )}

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

                <input
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="搜尋 LINE 名稱或群組暱稱"
                    aria-label="搜尋會員"
                    className="w-full text-sm border rounded-lg px-3 py-2 bg-white"
                />

                <div className="bg-white rounded-xl shadow-sm border border-slate-200 divide-y">
                    {list.length === 0 ? (
                        <p className="text-xs text-gray-400 text-center py-6">
                            {keyword ? `找不到符合「${query.trim()}」的${MEMBER_STATUS[activeTab].label}會員。` : `沒有${MEMBER_STATUS[activeTab].label}的會員。`}
                        </p>
                    ) : (
                        list.map((u) => {
                            const draft = nicknameDrafts[u.id] ?? u.groupNickname ?? ''
                            const isMe = u.id === me?.id
                            return (
                                <div key={u.id} className="p-3 space-y-2">
                                    <div className="flex items-center justify-between gap-2">
                                        <div className="min-w-0">
                                            <span className="font-bold text-sm">{u.lineDisplayName}</span>
                                            {u.role === 'ADMIN' && (
                                                <span className="ml-1 text-xs text-slate-500">
                                                    （管理員{u.configuredAdmin ? '・環境變數設定' : ''}）
                                                </span>
                                            )}
                                            <div className="text-[10px] text-gray-400">
                                                登入於 {new Date(u.createdAt).toLocaleString()}・
                                                {u.orderCount > 0 ? `下過 ${u.orderCount} 盒的單` : '沒下過單'}
                                            </div>
                                        </div>
                                        <div className="flex flex-wrap justify-end gap-2 shrink-0">
                                            {u.status !== 'APPROVED' && (
                                                <button
                                                    onClick={() => updateMember(u.id, { status: 'APPROVED' })}
                                                    className="text-xs bg-emerald-600 text-white px-3 py-1 rounded font-bold"
                                                >
                                                    核准
                                                </button>
                                            )}
                                            {u.status !== 'DISABLED' && !isMe && (
                                                <button
                                                    onClick={() => updateMember(u.id, { status: 'DISABLED' })}
                                                    className="text-xs bg-red-50 text-red-700 border border-red-200 px-3 py-1 rounded"
                                                >
                                                    停用
                                                </button>
                                            )}
                                            {/* 管理員 → 取消管理員；一般會員：沒下過單 → 刪除（有後台操作紀錄的除外）、下過單 → 清除個資 */}
                                            {!isMe && u.role === 'ADMIN' && (
                                                <button
                                                    onClick={() => demoteAdmin(u)}
                                                    disabled={busy || u.configuredAdmin}
                                                    title={
                                                        u.configuredAdmin
                                                            ? '寫在環境變數 ADMIN_LINE_USER_IDS，登入時會自動恢復管理員，請先從環境變數移除'
                                                            : undefined
                                                    }
                                                    className="text-xs text-gray-500 border border-gray-300 px-3 py-1 rounded disabled:opacity-40"
                                                >
                                                    取消管理員
                                                </button>
                                            )}
                                            {!isMe &&
                                                u.role !== 'ADMIN' &&
                                                (u.orderCount === 0 ? (
                                                    <button
                                                        onClick={() => deleteMember(u)}
                                                        disabled={busy || u.hasStaffRecords}
                                                        title={u.hasStaffRecords ? '有後台操作紀錄，刪除後會查不到是誰做的，請改用停用' : undefined}
                                                        className="text-xs text-gray-500 border border-gray-300 px-3 py-1 rounded disabled:opacity-40"
                                                    >
                                                        刪除
                                                    </button>
                                                ) : (
                                                    <button
                                                        onClick={() => anonymizeMember(u)}
                                                        disabled={busy}
                                                        className="text-xs text-gray-500 border border-gray-300 px-3 py-1 rounded disabled:opacity-40"
                                                    >
                                                        清除個資
                                                    </button>
                                                ))}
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

                {/* 已清除個資的帳號：只保留給對帳用，預設收合 */}
                {anonymizedList.length > 0 && (
                    <div className="bg-white rounded-xl shadow-sm border border-slate-200">
                        <button
                            onClick={() => setShowAnonymized((v) => !v)}
                            aria-expanded={showAnonymized}
                            className="w-full flex justify-between px-3 py-3 text-xs text-gray-500"
                        >
                            <span>已清除個資（{anonymizedList.length}）・保留給對帳用</span>
                            <span>{showAnonymized ? '收合 ▲' : '展開 ▼'}</span>
                        </button>
                        {showAnonymized && (
                            <div className="divide-y border-t">
                                {anonymizedList.map((u) => (
                                    <div key={u.id} className="px-3 py-2 flex items-center justify-between gap-2 text-gray-400">
                                        <span className="text-sm">{u.lineDisplayName}</span>
                                        <span className="text-[10px]">保留 {u.orderCount} 盒的訂單紀錄</span>
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>
                )}
            </div>
        </main>
    )
}
