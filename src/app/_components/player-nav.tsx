'use client'

import Link from 'next/link'
import { useEffect, useState, type ReactNode } from 'react'
import { loadMe } from '@/lib/core/me'
import { isStaff } from '@/lib/core/roles'
import { summarizeTodo, type MyOrderRow } from '@/lib/order/my-todo'
import { BookIcon, GearIcon, HomeIcon, UserIcon } from './icons'

// 前台底部導覽（大廳、我的訂單、說明；管理員 / 助手多一格後台）
// - 群友多半在手機的 LINE 裡打開，拇指按底部最順手；取代原本頁首那排按鈕
// - badge：「我的訂單」上的紅色數字＝群友要動手的卡盒數（待結帳、待補繳，見 lib/order/my-todo）
// - 固定在畫面底部：用到的頁面內容底部要留空間（pb-24），避免最後一段被擋住
// - 卡盒預購頁、單一卡盒的訂單頁有自己的底部送出 / 結帳列，不放這個

export type PlayerTab = 'lobby' | 'orders' | 'help'

export default function PlayerNav({ active, staff = false, badge = 0 }: { active: PlayerTab; staff?: boolean; badge?: number }) {
    const items: { key: PlayerTab | 'admin'; href: string; label: string; icon: ReactNode; badge?: number }[] = [
        { key: 'lobby', href: '/', label: '大廳', icon: <HomeIcon /> },
        { key: 'orders', href: '/orders', label: '我的訂單', icon: <UserIcon />, badge },
        { key: 'help', href: '/help', label: '說明', icon: <BookIcon /> },
        ...(staff ? [{ key: 'admin' as const, href: '/admin', label: '後台', icon: <GearIcon /> }] : []),
    ]
    return (
        <nav
            aria-label="主選單"
            className="fixed bottom-0 inset-x-0 z-20 bg-white border-t border-gray-200 pb-[env(safe-area-inset-bottom)]"
        >
            <div className="max-w-md mx-auto grid" style={{ gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))` }}>
                {items.map((it) => {
                    const current = it.key === active
                    return (
                        <Link
                            key={it.key}
                            href={it.href}
                            aria-current={current ? 'page' : undefined}
                            className={`relative flex flex-col items-center gap-0.5 pt-2 pb-2 min-h-14 text-[11px] ${
                                current ? 'text-emerald-700 font-bold' : 'text-gray-500 hover:text-gray-700'
                            }`}
                        >
                            {it.icon}
                            <span>{it.label}</span>
                            {!!it.badge && it.badge > 0 && (
                                <span
                                    className="absolute top-1 left-[55%] min-w-4 h-4 px-1 rounded-full bg-red-600 text-white text-[10px] font-bold flex items-center justify-center"
                                    aria-label={`${it.badge} 盒要處理`}
                                >
                                    {it.badge}
                                </span>
                            )}
                        </Link>
                    )
                })}
            </div>
        </nav>
    )
}

// 伺服器渲染、拿不到登入身分的頁面（使用說明）用這個：瀏覽器載入後自己確認身分，
// 跟大廳、我的訂單一樣顯示後台分頁與紅色數字
export function PlayerNavAuto({ active }: { active: PlayerTab }) {
    const [state, setState] = useState<{ staff: boolean; badge: number }>({ staff: false, badge: 0 })
    useEffect(() => {
        let ignore = false
        loadMe().then(async (me) => {
            let badge = 0
            if (me?.status === 'APPROVED') {
                try {
                    const data = await fetch('/api/my/orders').then((r) => r.json())
                    if (data.success)
                        badge =
                            summarizeTodo(data.orders as MyOrderRow[]).actionBoxes + (data.boxOrders ?? []).filter((b: { needsCheckout: boolean }) => b.needsCheckout).length
                } catch (e) {
                    console.error(e)
                }
            }
            if (!ignore) setState({ staff: isStaff(me), badge })
        })
        return () => {
            ignore = true
        }
    }, [])
    return <PlayerNav active={active} staff={state.staff} badge={state.badge} />
}
