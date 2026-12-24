'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useIsAdmin } from './use-role'
import { isItemMode } from '@/lib/box/category'
import type { BoxInfo } from './box-bar'

// 後台頁首的導覽（AdminHeader 依網址自動決定顯示哪一排，各頁不用另外設定）
// - 卡盒功能頁（/admin/settings|orders|opening|bills|returns|ruten/[代號]）：同一盒的功能分頁，直接切換不用回後台首頁
// - 後台首頁與整間店的頁面：卡盒、會員、財務、系統；說明在頁首右上角的 ❓
// - 兩排都是平均切開的格子（GridNav），圖示在上、兩個字在下，手機上不用滑動；完整名稱在滑過的說明
//   系統維護與操作紀錄收在「系統」底下（system-tabs），點「系統」預設打開系統維護（操作紀錄要點了才撈）
// - 換卡盒用頁首的卡盒標示（box-bar），或回後台首頁（頁首的「← 後台」會記住目前的卡盒）
// - 只有管理員能用的分頁（卡盒設定、系統）助手看不到（格子跟著變少）
// 提醒數字與卡盒基本資料來自 /api/admin/nav-counts（由 AdminHeader 載入一次，導覽與卡盒標示共用）

export type NavData = {
    pendingMembers: number
    openAdjustments: number
    unconfirmedPayments: number
    pendingReturns: number
    stale: { unpaid: number; adjustments: number; unconfirmed: number } | null // 放太久沒處理（超過 7 天沒結帳 / 退款補收沒結清）；卡盒功能頁為 null
    box: BoxInfo | null
}

// short：分頁上的兩個字；full：滑過顯示的完整名稱
// 明細・分卡：還沒公布配卡叫「明細」（訂購明細），公布後叫「分卡」（分卡清單），跟後台首頁的功能按鈕一致
const BOX_TABS = [
    { seg: 'settings', icon: '🕒', short: '設定', full: '預購設定・型錄與卡表', adminOnly: true },
    { seg: 'orders', icon: '📋', short: '明細', full: '訂購明細' },
    { seg: 'opening', icon: '🎴', short: '配卡', full: '開盒配卡' },
    { seg: 'bills', icon: '💰', short: '定價', full: '定價與費用' },
    { seg: 'ruten', icon: '📦', short: '庫存', full: '庫存與露天' },
    { seg: 'returns', icon: '↩️', short: '退卡', full: '退卡申請' },
] as const
const BOX_SEGS: readonly string[] = BOX_TABS.map((t) => t.seg)

// 網址 → 目前在哪個卡盒的哪個功能；不是卡盒功能頁回傳 null
export function boxPageOf(pathname: string): { seg: string; code: string } | null {
    const m = pathname.match(/^\/admin\/([^/]+)\/([^/]+)/)
    if (!m || !BOX_SEGS.includes(m[1])) return null
    return { seg: m[1], code: decodeURIComponent(m[2]) }
}

// 讓設定、會員、財務頁在異動後通知頁首導覽重新抓取提醒數字與卡盒狀態
export const ADMIN_NAV_CHANGED_EVENT = 'admin-nav-changed'
export function notifyAdminNavChanged() {
    if (typeof window !== 'undefined') window.dispatchEvent(new Event(ADMIN_NAV_CHANGED_EVENT))
}

// 結果連同卡盒代號一起存：換卡盒時新資料回來前回傳 null，不會在新代號旁邊顯示上一盒的名稱
export function useNavData(code: string | null): NavData | null {
    const [state, setState] = useState<{ code: string | null; data: NavData } | null>(null)
    const [tick, setTick] = useState(0)
    useEffect(() => {
        const refresh = () => setTick((t) => t + 1)
        window.addEventListener(ADMIN_NAV_CHANGED_EVENT, refresh)
        return () => window.removeEventListener(ADMIN_NAV_CHANGED_EVENT, refresh)
    }, [])
    useEffect(() => {
        let ignore = false
        fetch(`/api/admin/nav-counts${code ? `?box=${encodeURIComponent(code)}` : ''}`)
            .then((r) => r.json())
            .then((d) => {
                if (!ignore && d.success) setState({ code, data: d })
            })
            .catch((e) => console.error(e))
        return () => {
            ignore = true
        }
    }, [code, tick])
    return state && state.code === code ? state.data : null
}

// 兩排分頁（卡盒功能、店的功能）共用的格子：一排平均切開，圖示在上、兩個字在下
// badge：右上角紅色數字（待處理筆數）；marker：左上角小圖示（財務的 ⏰ = 有放太久沒處理的）；full：完整名稱（滑過與讀屏）
// fullReload：用整頁載入（<a>）而不是 Link（回前台時一定看到最新的大廳）
export type GridItem = {
    key: string
    href: string
    icon: string
    label: string
    full: string
    active: boolean
    badge?: number
    marker?: string
    title?: string
    fullReload?: boolean
    onClick?: () => void
}

function GridNav({ label, items }: { label: string; items: GridItem[] }) {
    return (
        <nav aria-label={label} className="grid gap-1" style={{ gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))` }}>
            {items.map((t) => {
                const Tag = t.fullReload ? 'a' : Link
                return (
                    <Tag
                        key={t.key}
                        href={t.href}
                        onClick={t.onClick}
                        aria-current={t.active ? 'page' : undefined}
                        aria-label={t.title ? `${t.full}（${t.title.replace(/\n/g, '，')}）` : t.full}
                        title={t.title ? `${t.full}\n${t.title}` : t.full}
                        className={`relative flex flex-col items-center gap-0.5 rounded-lg py-1.5 text-[11px] leading-none ${
                            t.active ? 'bg-white text-slate-800 font-bold' : 'bg-slate-700 text-slate-100 hover:bg-slate-600'
                        }`}
                    >
                        <span aria-hidden className="text-base leading-none">
                            {t.icon}
                        </span>
                        <span>{t.label}</span>
                        {t.marker && (
                            <span aria-hidden className="absolute top-0.5 left-1 text-[11px] leading-none">
                                {t.marker}
                            </span>
                        )}
                        {!!t.badge && t.badge > 0 && (
                            <span className="absolute top-0.5 right-1 min-w-4 h-4 px-1 rounded-full bg-red-600 text-white text-[10px] font-bold flex items-center justify-center">
                                {t.badge}
                            </span>
                        )}
                    </Tag>
                )
            })}
        </nav>
    )
}

// trailing：店的頁面接在分頁後面的格子（說明、← 前台 / 後台；卡盒功能頁放在頁首右上角，不在這一排）
export default function AdminNav({ pathname, counts, trailing = [] }: { pathname: string; counts: NavData | null; trailing?: GridItem[] }) {
    const admin = useIsAdmin()
    const boxPage = boxPageOf(pathname)

    if (boxPage) {
        const enc = encodeURIComponent(boxPage.code)
        const allocated = !!counts?.box?.allocatedAt
        const itemMode = isItemMode(counts?.box)
        // 沒有單卡預購的卡盒（只在型錄、周邊或只上露天）：訂購明細、開盒配卡、定價、退卡都是預購的，只留設定與庫存
        const noPreorder = !!counts?.box && counts.box.kind !== 'PREORDER'
        const tabs = BOX_TABS.filter(
            (t) => (!('adminOnly' in t) || admin === true) && (!noPreorder || t.seg === 'settings' || t.seg === 'ruten')
        )
        const returns = counts?.pendingReturns ?? 0
        return (
            <GridNav
                label={itemMode ? '商品功能' : '卡盒功能'}
                items={tabs.map((t) => {
                    const pick = t.seg === 'orders' && allocated
                    // 設定：有單卡預購叫「預購設定」（另一個分頁是型錄與卡表）；沒有的只有型錄與卡表（周邊叫「商品」）
                    const settings = t.seg === 'settings'
                    return {
                        key: t.seg,
                        href: `/admin/${t.seg}/${enc}`,
                        icon: settings && noPreorder ? (itemMode ? '📦' : '🃏') : t.icon,
                        label: pick ? '分卡' : settings && noPreorder ? (itemMode ? '商品' : '型錄') : t.short,
                        full: pick ? '分卡清單' : settings ? (noPreorder ? (itemMode ? '商品清單' : '型錄與卡表') : '預購設定・型錄與卡表') : t.full,
                        active: t.seg === boxPage.seg,
                        badge: t.seg === 'returns' ? returns : undefined,
                        title: t.seg === 'returns' && returns > 0 ? `${returns} 筆退卡待審核` : undefined,
                    }
                })}
            />
        )
    }

    // 財務分頁滑過顯示的說明：即時待確認收款＋未結清退款 / 補收（紅色數字）、放太久沒處理（⏰）
    const stale = counts?.stale
    const staleCount = (stale?.unpaid ?? 0) + (stale?.adjustments ?? 0) + (stale?.unconfirmed ?? 0)
    const unconfirmedPayments = counts?.unconfirmedPayments ?? 0
    const financeBadge = (counts?.openAdjustments ?? 0) + unconfirmedPayments
    const financeTitle = [
        unconfirmedPayments ? `${unconfirmedPayments} 筆群友已結帳，待確認收款` : '',
        counts?.openAdjustments ? `${counts.openAdjustments} 筆退款 / 補收未結清` : '',
        stale?.unpaid ? `⏰ ${stale.unpaid} 位群友定版後超過 7 天還沒結帳` : '',
        stale?.adjustments ? `⏰ ${stale.adjustments} 筆退款 / 補收超過 7 天沒結清` : '',
        stale?.unconfirmed ? `⏰ ${stale.unconfirmed} 位群友結帳超過 7 天，還沒確認收款` : '',
    ]
        .filter(Boolean)
        .join('\n')

    const shopTabs: GridItem[] = [
        {
            key: 'boxes',
            href: '/admin',
            icon: '📋',
            label: '清單',
            full: '卡盒與周邊',
            active: pathname === '/admin',
            onClick: pathname === '/admin' ? () => window.dispatchEvent(new Event('admin-open-list')) : undefined,
        },
        {
            key: 'members',
            href: '/admin/members',
            icon: '👥',
            label: '會員',
            full: '會員管理',
            active: pathname.startsWith('/admin/members'),
            badge: counts?.pendingMembers,
            title: counts?.pendingMembers ? `${counts.pendingMembers} 位會員待審核` : undefined,
        },
        {
            key: 'finance',
            // 有待確認收款或放太久沒處理的（⏰）時直接跳到第 1 個分頁：手機看不到滑過的說明，點進去就看到名單
            href: unconfirmedPayments > 0 || stale?.unpaid || stale?.unconfirmed ? '/admin/finance#stale' : '/admin/finance',
            icon: '💵',
            label: '財務',
            full: '財務',
            active: pathname.startsWith('/admin/finance'),
            badge: financeBadge || undefined,
            marker: staleCount > 0 ? '⏰' : undefined,
            title: financeTitle || undefined,
        },
        ...(admin === true
            ? [
                  {
                      key: 'system',
                      href: '/admin/system',
                      icon: '🛠️',
                      label: '系統',
                      full: '系統（系統維護・操作紀錄）',
                      active: pathname.startsWith('/admin/system') || pathname.startsWith('/admin/logs'),
                  },
              ]
            : []),
    ]
    return <GridNav label="後台功能" items={[...shopTabs, ...trailing]} />
}
