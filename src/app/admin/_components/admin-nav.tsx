'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useIsAdmin } from './use-role'

// 後台頁首的導覽（AdminHeader 依網址自動決定顯示哪一排，各頁不用另外設定）
// - 卡盒功能頁（/admin/settings|orders|opening|bills|returns|ruten/[代號]）：同一盒的功能分頁，直接切換不用回後台首頁
// - 後台首頁與整間店的頁面（會員管理、財務、操作紀錄）：店的功能分頁；說明頁另開，有「← 後台」可以回來
// - 換卡盒才回後台首頁（頁首的「← 後台」會記住目前的卡盒）
// - 只有管理員能用的分頁（卡盒設定、操作紀錄）助手看不到；手機上這一排可以左右滑動
// 提醒數字來自 /api/admin/nav-counts

type Counts = { pendingMembers: number; openAdjustments: number; pendingReturns: number }

const BOX_TABS = [
    { seg: 'settings', label: '🗂️ 設定', adminOnly: true },
    { seg: 'orders', label: '📋 明細・分卡' },
    { seg: 'opening', label: '🎴 開盒配卡' },
    { seg: 'bills', label: '💰 定價與費用' },
    { seg: 'ruten', label: '🛒 露天' },
    { seg: 'returns', label: '↩️ 退卡' },
] as const
const BOX_SEGS: readonly string[] = BOX_TABS.map((t) => t.seg)

// 網址 → 目前在哪個卡盒的哪個功能；不是卡盒功能頁回傳 null
export function boxPageOf(pathname: string): { seg: string; code: string } | null {
    const m = pathname.match(/^\/admin\/([^/]+)\/([^/]+)/)
    if (!m || !BOX_SEGS.includes(m[1])) return null
    return { seg: m[1], code: decodeURIComponent(m[2]) }
}

function useNavCounts(code: string | null): Counts | null {
    const [counts, setCounts] = useState<Counts | null>(null)
    useEffect(() => {
        let ignore = false
        fetch(`/api/admin/nav-counts${code ? `?box=${encodeURIComponent(code)}` : ''}`)
            .then((r) => r.json())
            .then((d) => {
                if (!ignore && d.success) setCounts(d)
            })
            .catch((e) => console.error(e))
        return () => {
            ignore = true
        }
    }, [code])
    return counts
}

function Tab({ href, active, badge, title, children }: { href: string; active: boolean; badge?: number; title?: string; children: string }) {
    return (
        <Link
            href={href}
            aria-current={active ? 'page' : undefined}
            title={title}
            className={`relative shrink-0 whitespace-nowrap text-xs px-3 py-1.5 rounded font-medium ${
                active ? 'bg-white text-slate-800 font-bold' : 'bg-slate-700 text-slate-100 hover:bg-slate-600'
            }`}
        >
            {children}
            {!!badge && badge > 0 && (
                <span className="ml-1 inline-flex min-w-4 h-4 px-1 rounded-full bg-red-600 text-white text-[10px] font-bold items-center justify-center">
                    {badge}
                </span>
            )}
        </Link>
    )
}

const row = 'flex gap-1.5 overflow-x-auto -mx-4 px-4 pb-0.5 [scrollbar-width:none]'

export default function AdminNav() {
    const pathname = usePathname()
    const admin = useIsAdmin()
    const boxPage = boxPageOf(pathname)
    const counts = useNavCounts(boxPage?.code ?? null)

    if (boxPage) {
        const enc = encodeURIComponent(boxPage.code)
        return (
            <nav aria-label="卡盒功能" className={row}>
                {BOX_TABS.filter((t) => !('adminOnly' in t) || admin === true).map((t) => (
                    <Tab
                        key={t.seg}
                        href={`/admin/${t.seg}/${enc}`}
                        active={t.seg === boxPage.seg}
                        badge={t.seg === 'returns' ? counts?.pendingReturns : undefined}
                        title={t.seg === 'returns' && counts?.pendingReturns ? `${counts.pendingReturns} 筆退卡待審核` : undefined}
                    >
                        {t.label}
                    </Tab>
                ))}
            </nav>
        )
    }

    const shopTabs = [
        { href: '/admin', label: '⚙️ 卡盒', active: pathname === '/admin' },
        {
            href: '/admin/members',
            label: '👥 會員管理',
            active: pathname.startsWith('/admin/members'),
            badge: counts?.pendingMembers,
            title: counts?.pendingMembers ? `${counts.pendingMembers} 位會員待審核` : undefined,
        },
        {
            href: '/admin/finance',
            label: '💵 財務',
            active: pathname.startsWith('/admin/finance'),
            badge: counts?.openAdjustments,
            title: counts?.openAdjustments ? `${counts.openAdjustments} 筆退款 / 補收未結清` : undefined,
        },
        ...(admin === true ? [{ href: '/admin/logs', label: '📜 操作紀錄', active: pathname.startsWith('/admin/logs') }] : []),
        { href: '/help#admin', label: '❓ 說明', active: false },
    ]
    return (
        <nav aria-label="後台功能" className={row}>
            {shopTabs.map((t) => (
                <Tab key={t.href} href={t.href} active={t.active} badge={'badge' in t ? t.badge : undefined} title={'title' in t ? t.title : undefined}>
                    {t.label}
                </Tab>
            ))}
        </nav>
    )
}
