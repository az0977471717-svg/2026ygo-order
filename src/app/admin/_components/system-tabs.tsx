'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'

// 「🛠️ 系統」分頁裡的小分頁（只有管理員）：系統維護、操作紀錄
// 頁首的店分頁只放得下 4 個，這兩個不常用、都是管理整間店的工具，所以收在「系統」底下
// 點「系統」預設打開系統維護（只查維護狀態）；操作紀錄要查時才點，才會撈紀錄
const TABS = [
    { href: '/admin/system', label: '🛠️ 系統維護' },
    { href: '/admin/logs', label: '📜 操作紀錄' },
]

export default function SystemTabs() {
    const pathname = usePathname()
    return (
        <nav aria-label="系統" className="grid grid-cols-2 bg-white rounded-xl shadow-sm p-1 text-sm font-bold">
            {TABS.map((t) => {
                const active = pathname.startsWith(t.href)
                return (
                    <Link
                        key={t.href}
                        href={t.href}
                        aria-current={active ? 'page' : undefined}
                        className={`text-center py-2 rounded-lg ${active ? 'bg-slate-800 text-white' : 'text-slate-500 hover:bg-slate-50'}`}
                    >
                        {t.label}
                    </Link>
                )
            })}
        </nav>
    )
}
