'use client'

import { logout, type Me } from '@/lib/core/me'
import { ROLE_LABELS, isStaffRole, type Role } from '@/lib/core/roles'
import { displayName } from '@/lib/box/display-name'
import LoginButton from '@/app/login-button'

// 依登入與審核狀態顯示提示：未登入 → 登入按鈕；待審核 / 停用 → 說明；已核准 → 顯示名稱與登出
export default function MemberNotice({ me }: { me: Me | null }) {
    if (!me) {
        return (
            <div className="bg-white p-4 rounded-xl shadow-sm border border-gray-100 flex items-center justify-between gap-3">
                <p className="text-sm text-gray-600">請先登入，群組成員經店長核准後即可預購。</p>
                <LoginButton className="shrink-0 bg-[#06C755] text-white px-4 py-2 rounded-lg font-bold text-sm hover:opacity-90" />
            </div>
        )
    }

    const name = displayName(me)

    if (me.status === 'PENDING') {
        return (
            <div className="bg-amber-50 border border-amber-200 text-amber-800 p-4 rounded-xl space-y-1">
                <div className="flex items-center justify-between gap-2">
                    <p className="text-sm font-bold">{name}，您的帳號正在等待店長審核</p>
                    <button type="button" onClick={logout} className="text-xs underline shrink-0 px-2 py-1.5 -mr-2">
                        登出
                    </button>
                </div>
                <p className="text-xs">核准後即可預購。請在群組告知店長您的 LINE 名稱「{me.lineDisplayName}」。</p>
                <p className="text-[10px] text-amber-600 break-all">LINE ID：{me.lineUserId}</p>
            </div>
        )
    }

    if (me.status === 'DISABLED') {
        return (
            <div className="bg-red-50 border border-red-200 text-red-700 p-4 rounded-xl flex items-center justify-between gap-2">
                <p className="text-sm">您的帳號已停用，如有疑問請聯絡店長。</p>
                <button type="button" onClick={logout} className="text-xs underline shrink-0 px-2 py-1.5 -mr-2">
                    登出
                </button>
            </div>
        )
    }

    return (
        <div className="flex items-center justify-between gap-2 text-xs text-gray-500 px-1">
            <span>
                已登入：<strong className="text-gray-700">{name}</strong>
                {isStaffRole(me.role) && <span className="ml-1 text-slate-500">（{ROLE_LABELS[me.role as Role]}）</span>}
            </span>
            <button type="button" onClick={logout} className="underline shrink-0 px-2 py-1.5 -mr-2">
                登出
            </button>
        </div>
    )
}
