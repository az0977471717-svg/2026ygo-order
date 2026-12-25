'use client'

import { useEffect, useState } from 'react'
import { loadMe, type Me } from '@/lib/core/me'
import { ROLE_LABELS, isAdmin, type Role, isStaffRole } from '@/lib/core/roles'
import PrivateTermEditor, { type PrivateTerm } from './private-term'
import AdminHeader from '@/app/admin/_components/admin-header'
import { notifyAdminNavChanged } from '@/app/admin/_components/admin-nav'
import { ask, notify } from '@/app/_components/dialog'

// 停用前列出的未結案項目（/api/admin/users/[id]/open-items）
type OpenSale = { saleId: number; boxCode: string; boxName: string; archived: boolean; waiting: number; unpaid: number; openAdjustments: number }

function disableConfirmText(name: string, sales: OpenSale[]) {
    const lines = [`確定要停用「${name}」？停用後對方不能下單、結帳，也不會再配到或遞補到卡。`]
    const toReturn = sales.filter((s) => !s.archived && s.unpaid > 0)
    const archivedUnpaid = sales.filter((s) => s.archived && s.unpaid > 0)
    const waiting = sales.filter((s) => !s.archived && s.waiting > 0)
    const adjustments = sales.filter((s) => s.openAdjustments > 0)
    if (toReturn.length > 0) {
        lines.push('', '⚠️ 以下配到、還沒結帳的卡會退回，遞補給排隊的人或成為庫存（退回後無法復原）：')
        lines.push(...toReturn.map((s) => `・${s.boxCode} ${s.boxName}：${s.unpaid} 張`))
    }
    if (waiting.length > 0) {
        lines.push('', '排隊中的號碼牌不會配到卡（重新核准後恢復排隊）：')
        lines.push(...waiting.map((s) => `・${s.boxCode} ${s.boxName}：${s.waiting} 張`))
    }
    if (archivedUnpaid.length > 0) {
        lines.push('', '已結束的盒子還有沒結帳的卡，無法重新分配，會列在財務頁「停用會員未結帳」：')
        lines.push(...archivedUnpaid.map((s) => `・${s.boxCode} ${s.boxName}：${s.unpaid} 張`))
    }
    if (adjustments.length > 0) {
        lines.push('', '還沒結清的退款 / 補繳，請到財務頁處理：')
        lines.push(...adjustments.map((s) => `・${s.boxCode} ${s.boxName}：${s.openAdjustments} 筆`))
    }
    lines.push('', '已結帳的卡不受影響。之後可在「已停用」分頁重新核准恢復。')
    return lines.join('\n')
}
// 會員審核：玩家用 LINE 登入後出現在這裡，確認是群組成員再核准；只有已核准的會員能下單
// 預設只顯示待審核，其他狀態用分頁切換
// 刪除與清除個資：
// - 沒下過單：「刪除」整筆刪除（有後台操作紀錄的帳號不能刪除，只能停用：紀錄只存 id，刪了就查不到是誰做的）
// - 下過單：「清除個資」，名稱改為已刪除會員 #編號、保留訂單與帳務（卡盒都結團、帳都結清後才能清除）
//   只給本人要求刪除資料時用；一般退群用「停用」，帳務上才看得到是誰
// - 搜尋：依 LINE 名稱或群組暱稱篩選；已停用分頁裡，已清除個資的帳號預設收合
// - 批次清除：一次刪除待審核超過一段時間、沒下過單的帳號
// 角色（規則見 lib/core/roles.ts）：
// - 管理員可以把已核准的會員設為助手或管理員、互換或改回一般會員；不能改自己
// - 助手只能核准待審核的會員、改暱稱；看不到停用、刪除、清除個資、批次清除與角色按鈕
// - 管理員 / 助手要先改回一般會員才能停用、刪除或清除個資
// - 寫在環境變數 ADMIN_LINE_USER_IDS 的管理員（店主）每次登入會自動恢復，後台不能改他的角色

const MEMBER_STATUS: Record<string, { label: string; className: string }> = {
    PENDING: { label: '待審核', className: 'bg-amber-100 text-amber-800' },
    APPROVED: { label: '已核准', className: 'bg-emerald-100 text-emerald-800' },
    DISABLED: { label: '已停用', className: 'bg-red-100 text-red-700' },
}
const TABS = ['PENDING', 'APPROVED', 'DISABLED'] as const

// GET /api/admin/users 回傳的成員（日期經 JSON 變成字串）
type Member = {
    id: string
    lineDisplayName: string
    groupNickname: string | null
    role: string
    status: string
    createdAt: string
    orderCount: number
    anonymized: boolean
    hasStaffRecords: boolean
    configuredAdmin: boolean
    privateTerm?: PrivateTerm // 只有管理員的回應才有
}

type UsersResult = { users: Member[]; cleanupDays: number; cleanupCount: number; error: string }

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
    const [users, setUsers] = useState<Member[]>([])
    const [error, setError] = useState('')
    const [loading, setLoading] = useState(true)
    const [tab, setTab] = useState<(typeof TABS)[number] | null>(null)
    const [nicknameDrafts, setNicknameDrafts] = useState<Record<string, string>>({})
    const [cleanupDays, setCleanupDays] = useState(0)
    // 批次清除的對象數量（伺服器依「待審核超過 cleanupDays 天、沒下過單」算好）
    const [staleCount, setStaleCount] = useState(0)
    const [busy, setBusy] = useState(false)
    // 搜尋（LINE 名稱或群組暱稱）；已清除個資的帳號預設收合；已核准會員的權限・停用區預設收合防誤觸
    const [query, setQuery] = useState('')
    const [showAnonymized, setShowAnonymized] = useState(false)
    const [expandedManage, setExpandedManage] = useState<Set<string>>(() => new Set())
    const toggleManage = (id: string) =>
        setExpandedManage((prev) => {
            const next = new Set(prev)
            if (next.has(id)) next.delete(id)
            else next.add(id)
            return next
        })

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

    // 刪除 / 清除個資 / 批次清除：確認後呼叫 API，成功後重新載入清單（都是做了不能復原的操作，確定按鈕用紅色）
    const runAction = async (
        confirmMessage: string,
        opts: { title: string; confirmText: string; cancelText: string },
        url: string,
        method: 'POST' | 'DELETE',
        failLabel: string
    ) => {
        if (!(await ask(confirmMessage, { danger: true, ...opts }))) return
        setBusy(true)
        try {
            const res = await fetch(url, { method })
            const data = await res.json()
            if (!data.success) {
                await notify(`${failLabel}: ${data.error}`, { title: '操作失敗' })
                return
            }
            if (data.message) await notify(data.message)
            applyUsers(await loadUsers())
            notifyAdminNavChanged()
        } catch (e) {
            console.error(e)
            await notify(`${failLabel}，請確認網路狀態`, { title: '操作失敗' })
        } finally {
            setBusy(false)
        }
    }

    const deleteMember = (u: Member) =>
        runAction(
            `確定刪除「${u.groupNickname || u.lineDisplayName}」？\n這位會員沒有下過單，帳號會整筆刪除。對方之後再登入會重新從待審核開始。`,
            { title: '刪除會員帳號', confirmText: '確定刪除', cancelText: '先不刪除' },
            `/api/admin/users/${u.id}`,
            'DELETE',
            '刪除失敗'
        )

    // 強制重新登入：可反悔（重新用 LINE 登入就好），不用紅色；但會把對方登出，仍先確認
    const forceLogout = async (u: Member) => {
        const name = u.groupNickname || u.lineDisplayName
        const ok = await ask(
            `確定讓「${name}」所有裝置上的登入失效？\n用在手機遺失、借別人登入過或懷疑帳號被盜用。對方的角色、訂單都不受影響，重新用 LINE 登入就能照常使用。`,
            { title: '強制重新登入', confirmText: '確定登出對方', cancelText: '先不要' }
        )
        if (!ok) return
        setBusy(true)
        try {
            const res = await fetch(`/api/admin/users/${u.id}/force-logout`, { method: 'POST' })
            const data = await res.json()
            await notify(data.success ? data.message : `強制重新登入失敗: ${data.error}`, data.success ? undefined : { title: '操作失敗' })
        } catch (e) {
            console.error(e)
            await notify('強制重新登入失敗，請確認網路狀態', { title: '操作失敗' })
        } finally {
            setBusy(false)
        }
    }

    const anonymizeMember = (u: Member) =>
        runAction(
            `確定清除「${u.groupNickname || u.lineDisplayName}」的個資？\n\n` +
                `⚠️ 只在本人要求刪除資料時使用。一般退群、不再參加請改用「停用」，帳務上才看得到是誰。\n\n` +
                `清除後：\n` +
                `・名稱改為「已刪除會員 #編號」，清掉暱稱與 LINE 帳號，帳號停用\n` +
                `・訂單與帳務紀錄保留，但財務、分卡清單、定價與費用都將看不出是誰訂購的\n` +
                `・無法復原，對方之後再登入會建立全新的帳號`,
            { title: '清除會員個資', confirmText: '確定清除個資', cancelText: '先不清個資' },
            `/api/admin/users/${u.id}/anonymize`,
            'POST',
            '清除個資失敗'
        )

    // 設定角色：權限會變，一律用紅色確認按鈕並說明這個角色能做什麼
    const ROLE_CONFIRM: Record<Role, string> = {
        ADMIN: '管理員有完整權限：預購設定、型錄與卡表、定價與定版、庫存停售、會員停用與角色設定、維護模式。',
        ASSISTANT: '助手可以處理開盒配卡、分卡、退卡、代加現貨、記帳、露天，以及核准新會員；不能改預購設定、型錄與卡表、定價定版、停用會員或設定角色。',
        PLAYER: '改回後不能再進後台。',
    }
    const setRole = async (u: { id: string; lineDisplayName: string; groupNickname: string | null }, role: Role) => {
        const name = u.groupNickname || u.lineDisplayName
        const action = role === 'PLAYER' ? '改回一般會員' : `設為${ROLE_LABELS[role]}`
        if (
            !(await ask(`確定把「${name}」${action}？\n${ROLE_CONFIRM[role]}`, {
                title: '變更會員角色',
                danger: true,
                confirmText: action,
                cancelText: '維持原角色',
            }))
        )
            return
        await updateMember(u.id, { role })
    }

    const updateMember = async (id: string, patch: { status?: string; groupNickname?: string; role?: Role }) => {
        if (busy) return
        setBusy(true)
        try {
            const res = await fetch(`/api/admin/users/${id}`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(patch),
            })
            const data = await res.json()
            if (!data.success) {
                await notify('更新失敗: ' + data.error, { title: '操作失敗' })
                return
            }
            if (patch.status) {
                // 狀態變更會影響頁首待審核數與超過 62 天批次清除人數，重載最新清單並刷新導覽紅點
                applyUsers(await loadUsers())
                notifyAdminNavChanged()
                // 停用時一起退回配卡：告訴店長退了幾張、哪幾盒沒退完
                if (data.message) {
                    await notify(data.message, { title: data.returnFailures?.length ? '已停用，但有卡片沒退完' : '已停用' })
                }
            } else {
                // 保留清單才有的欄位（下單數、是否已清除個資、加入日期）
                setUsers((prev) => prev.map((u) => (u.id === id ? { ...u, ...data.user, createdAt: u.createdAt } : u)))
            }
            setNicknameDrafts((prev) => {
                const next = { ...prev }
                delete next[id]
                return next
            })
        } catch (e) {
            console.error(e)
            await notify('更新請求失敗，請確認伺服器狀態', { title: '操作失敗' })
        } finally {
            setBusy(false)
        }
    }

    // 停用前先列出還沒結案的東西：停用的人不能拿到卡，還沒封存的盒子裡配到、還沒結帳的卡會一起退回（lib/members/disable-member）
    // 已結帳的卡不動；已封存的盒子卡無法重新分配，留在財務頁「停用會員未結帳」
    const disableMember = async (u: { id: string; lineDisplayName: string; groupNickname: string | null }) => {
        if (busy) return
        const name = u.groupNickname || u.lineDisplayName
        let sales: OpenSale[]
        try {
            const data = await fetch(`/api/admin/users/${u.id}/open-items`).then((r) => r.json())
            if (!data.success) throw new Error(data.error)
            sales = data.sales
        } catch (e: unknown) {
            await notify(`讀取這位會員的訂單失敗：${e instanceof Error ? e.message : '請確認網路狀態'}`, { title: '操作失敗' })
            return
        }
        const ok = await ask(disableConfirmText(name, sales), {
            title: '停用會員',
            confirmText: sales.some((s) => !s.archived && s.unpaid > 0) ? '退回配卡並停用' : '確定停用',
            cancelText: '先不停用',
            danger: true,
        })
        if (!ok) return
        await updateMember(u.id, { status: 'DISABLED' })
    }

    if (loading) return <div className="p-8 text-center text-gray-500">載入會員中...</div>

    // 助手：只能核准待審核、改暱稱（API 也會擋）
    const admin = isAdmin(me)

    const counts = Object.fromEntries(TABS.map((s) => [s, users.filter((u) => u.status === s).length]))
    // 沒選分頁時：有待審核就顯示待審核，否則顯示已核准
    const activeTab = tab ?? (counts.PENDING > 0 ? 'PENDING' : 'APPROVED')
    const keyword = query.trim().toLowerCase()
    const matches = (u: Member) =>
        !keyword ||
        u.lineDisplayName.toLowerCase().includes(keyword) ||
        (u.groupNickname ?? '').toLowerCase().includes(keyword)
    const tabUsers = users.filter((u) => u.status === activeTab && matches(u))
    // 一般會員照常列出；已清除個資的帳號（只會在已停用分頁）另外收在下方
    const list = tabUsers.filter((u) => !u.anonymized)
    const anonymizedList = tabUsers.filter((u) => u.anonymized)

    return (
        <main className="min-h-screen bg-gray-100 pb-12 text-gray-800">
            <AdminHeader title="👥 會員管理" subtitle="審核新會員、暱稱、停用與角色；確認是群組成員再核准" backHref="/admin" />

            <div className="max-w-2xl mx-auto p-4 space-y-3">
                {error && <div className="bg-red-50 border border-red-200 text-red-700 text-sm p-3 rounded-lg">{error}</div>}

                {/* 批次清除久未審核、沒下過單的帳號 */}
                {admin && cleanupDays > 0 && (
                    <div className="flex items-center justify-between gap-2 bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs text-gray-600">
                        <span>
                            待審核超過 {cleanupDays} 天、沒下過單的帳號：<strong className="text-gray-800">{staleCount}</strong> 個
                        </span>
                        <button
                            onClick={() =>
                                runAction(
                                    `確定刪除 ${staleCount} 個待審核超過 ${cleanupDays} 天、沒下過單的帳號？\n對方之後再登入會重新從待審核開始。`,
                                    { title: '批次清除待審核帳號', confirmText: '批次清除', cancelText: '先不清除' },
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
                            const isStaffMember = u.role === 'ADMIN' || u.role === 'ASSISTANT'
                            // 角色按鈕：管理員才看得到；不能改自己、店主（環境變數）；只能設定已核准的會員
                            const roleTargets: Role[] =
                                admin && !isMe && !u.configuredAdmin && u.status === 'APPROVED'
                                    ? (['ASSISTANT', 'ADMIN', 'PLAYER'] as Role[]).filter((r) => r !== u.role)
                                    : []
                            const canDangerManage = admin && !isMe && !isStaffMember
                            const hasApprovedManage = u.status === 'APPROVED' && (roleTargets.length > 0 || canDangerManage)
                            const manageOpen = expandedManage.has(u.id)
                            const canApprove = u.status !== 'APPROVED' && (admin || (u.status === 'PENDING' && !isStaffRole(u.role)))
                            return (
                                <div key={u.id} className="p-3 space-y-2.5">
                                    <div className="flex items-start justify-between gap-2">
                                        <div className="min-w-0">
                                            <span className="font-bold text-sm">{u.lineDisplayName}</span>
                                            {isStaffMember && (
                                                <span className="ml-1 text-xs text-slate-500">
                                                    （{ROLE_LABELS[u.role as Role]}{u.configuredAdmin ? '・店主，環境變數設定' : ''}）
                                                </span>
                                            )}
                                            <div className="text-[10px] text-gray-400">
                                                登入於 {new Date(u.createdAt).toLocaleString()}・
                                                {u.orderCount > 0 ? `下過 ${u.orderCount} 盒的單` : '沒下過單'}
                                            </div>
                                        </div>
                                        {/* 已核准會員：極低頻的權限切換、停用、清除個資收合在「權限・停用 ▾」裡防日常誤觸 */}
                                        {hasApprovedManage && (
                                            <button
                                                type="button"
                                                onClick={() => toggleManage(u.id)}
                                                aria-expanded={manageOpen}
                                                className="shrink-0 text-xs font-bold border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 px-2.5 py-1.5 rounded-lg"
                                            >
                                                權限・停用 {manageOpen ? '▴' : '▾'}
                                            </button>
                                        )}
                                    </div>
                                    {admin && u.status !== 'DISABLED' && u.privateTerm !== undefined && (
                                        <PrivateTermEditor userId={u.id} name={u.groupNickname || u.lineDisplayName} term={u.privateTerm} onSaved={() => void loadUsers().then(applyUsers)} />
                                    )}
                                    <div className="flex items-center gap-2">
                                        <input
                                            value={draft}
                                            onChange={(e) => setNicknameDrafts((prev) => ({ ...prev, [u.id]: e.target.value }))}
                                            placeholder="群組暱稱"
                                            maxLength={30}
                                            aria-label={`${u.lineDisplayName} 的群組暱稱`}
                                            className="flex-1 min-w-0 text-xs border rounded-lg px-2.5 py-1.5 bg-gray-50"
                                        />
                                        {nicknameDrafts[u.id] !== undefined && draft !== (u.groupNickname ?? '') && (
                                            <button
                                                type="button"
                                                onClick={() => updateMember(u.id, { groupNickname: draft })}
                                                disabled={busy}
                                                className="text-xs bg-slate-800 hover:bg-slate-900 text-white px-3 py-1.5 rounded-lg font-bold shrink-0 disabled:opacity-40"
                                            >
                                                💾 儲存暱稱
                                            </button>
                                        )}
                                    </div>
                                    {/* 待審核／已停用操作列：統一左拒絕（刪除／停用）、右核准 */}
                                    {u.status !== 'APPROVED' && (canApprove || canDangerManage) && (
                                        <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100">
                                            <div className="flex items-center gap-2">
                                                {canDangerManage &&
                                                    (u.orderCount === 0 ? (
                                                        <button
                                                            type="button"
                                                            onClick={() => deleteMember(u)}
                                                            disabled={busy || u.hasStaffRecords}
                                                            title={u.hasStaffRecords ? '有後台操作紀錄，刪除後會查不到是誰做的，請改用停用' : undefined}
                                                            className="text-xs text-slate-500 underline underline-offset-2 px-1 py-1 disabled:opacity-40"
                                                        >
                                                            刪除
                                                        </button>
                                                    ) : (
                                                        <button
                                                            type="button"
                                                            onClick={() => anonymizeMember(u)}
                                                            disabled={busy}
                                                            className="text-xs text-red-700 underline underline-offset-2 px-1 py-1 disabled:opacity-40"
                                                        >
                                                            清除個資（不可復原）
                                                        </button>
                                                    ))}
                                                {canDangerManage && u.status !== 'DISABLED' && (
                                                    <button
                                                        type="button"
                                                        onClick={() => disableMember(u)}
                                                        disabled={busy}
                                                        className="text-xs border border-red-300 bg-white hover:bg-red-50 text-red-700 px-2.5 py-1.5 rounded-lg font-bold disabled:opacity-40"
                                                    >
                                                        停用
                                                    </button>
                                                )}
                                            </div>
                                            {canApprove && (
                                                <button
                                                    type="button"
                                                    onClick={() => updateMember(u.id, { status: 'APPROVED' })}
                                                    disabled={busy}
                                                    className="text-xs bg-emerald-600 hover:bg-emerald-700 text-white px-4 py-1.5 rounded-lg font-bold disabled:opacity-40"
                                                >
                                                    {u.status === 'PENDING' ? '✓ 核准加入' : '✓ 重新核准'}
                                                </button>
                                            )}
                                        </div>
                                    )}
                                    {/* 已核准展開區：角色、停用帳號、刪除／清除個資 */}
                                    {hasApprovedManage && manageOpen && (
                                        <div className="pt-2.5 border-t border-dashed border-slate-200 space-y-2.5 text-xs">
                                            {roleTargets.length > 0 && (
                                                <div className="flex flex-wrap items-center gap-2">
                                                    <span className="text-gray-500">角色：</span>
                                                    {roleTargets.map((r) => (
                                                        <button
                                                            key={r}
                                                            type="button"
                                                            onClick={() => setRole(u, r)}
                                                            disabled={busy}
                                                            className="text-slate-700 border border-slate-300 bg-white hover:bg-slate-50 px-2.5 py-1 rounded-lg font-bold disabled:opacity-40"
                                                        >
                                                            {r === 'PLAYER' ? '改回一般會員' : `設為${ROLE_LABELS[r]}`}
                                                        </button>
                                                    ))}
                                                </div>
                                            )}
                                            {admin && !isMe && (
                                                <div className="flex flex-wrap items-center gap-2">
                                                    <span className="text-gray-500">登入：</span>
                                                    <button
                                                        type="button"
                                                        onClick={() => forceLogout(u)}
                                                        disabled={busy}
                                                        className="text-slate-700 border border-slate-300 bg-white hover:bg-slate-50 px-2.5 py-1 rounded-lg font-bold disabled:opacity-40"
                                                    >
                                                        強制重新登入
                                                    </button>
                                                </div>
                                            )}
                                            {canDangerManage && (
                                                <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100">
                                                    <button
                                                        type="button"
                                                        onClick={() => disableMember(u)}
                                                        disabled={busy}
                                                        className="border border-red-300 bg-white hover:bg-red-50 text-red-700 px-3 py-1.5 rounded-lg font-bold disabled:opacity-40"
                                                    >
                                                        停用帳號
                                                    </button>
                                                    {u.orderCount === 0 ? (
                                                        <button
                                                            type="button"
                                                            onClick={() => deleteMember(u)}
                                                            disabled={busy || u.hasStaffRecords}
                                                            title={u.hasStaffRecords ? '有後台操作紀錄，刪除後會查不到是誰做的，請改用停用' : undefined}
                                                            className="text-red-700 underline underline-offset-2 px-1 py-1 disabled:opacity-40"
                                                        >
                                                            刪除帳號
                                                        </button>
                                                    ) : (
                                                        <button
                                                            type="button"
                                                            onClick={() => anonymizeMember(u)}
                                                            disabled={busy}
                                                            className="text-red-700 underline underline-offset-2 px-1 py-1 disabled:opacity-40"
                                                        >
                                                            清除個資（不可復原）
                                                        </button>
                                                    )}
                                                </div>
                                            )}
                                        </div>
                                    )}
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
