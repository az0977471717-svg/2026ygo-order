'use client'

import { useEffect, useState } from 'react'
import { usePathname } from 'next/navigation'
import { DARK_CLASS, DARK_STORAGE_KEY, isPlayerPath, THEME_CLASS } from '@/lib/core/player-theme'

// 群友端配色（規則見 lib/core/player-theme）

const readDark = () => {
    try {
        return localStorage.getItem(DARK_STORAGE_KEY) === '1'
    } catch {
        return false
    }
}

const apply = (pathname: string, dark: boolean) => {
    const c = document.documentElement.classList
    const player = isPlayerPath(pathname)
    c.toggle(THEME_CLASS, player)
    c.toggle(DARK_CLASS, player && dark)
}

// 放在 root layout：在前台 / 後台之間切換頁面時（不整頁重新載入），跟著網址加上或拿掉配色
export function PlayerThemeSync() {
    const pathname = usePathname()
    useEffect(() => {
        apply(pathname, readDark())
    }, [pathname])
    return null
}

// 深色模式開關（我的訂單頁）：只影響這台裝置；可附掛登出按鈕放在底部設定區，避免在頂部誤觸
export function DarkModeToggle({ onLogout }: { onLogout?: () => void }) {
    const [dark, setDark] = useState(false)
    // 瀏覽器載入後才讀得到這台裝置的設定
    // eslint-disable-next-line react-hooks/set-state-in-effect
    useEffect(() => setDark(readDark()), [])

    const toggle = () => {
        const next = !dark
        setDark(next)
        try {
            if (next) localStorage.setItem(DARK_STORAGE_KEY, '1')
            else localStorage.removeItem(DARK_STORAGE_KEY)
        } catch {}
        apply(window.location.pathname, next)
    }

    return (
        <div className="bg-white rounded-2xl shadow-sm border border-gray-200 px-4 py-3 space-y-2">
            <div className="flex items-center justify-between gap-3">
                <div>
                    <p className="text-sm font-bold">深色模式</p>
                    <p className="text-[11px] text-gray-600">晚上看比較不刺眼，只會改這台手機</p>
                </div>
                <button
                    type="button"
                    role="switch"
                    aria-checked={dark}
                    aria-label="深色模式"
                    onClick={toggle}
                    className={`relative w-12 h-7 shrink-0 rounded-full transition-colors ${dark ? 'bg-emerald-600' : 'bg-gray-300'}`}
                >
                    <span
                        aria-hidden
                        className={`absolute top-1 left-1 w-5 h-5 rounded-full bg-[#fff] shadow transition-transform ${dark ? 'translate-x-5' : ''}`}
                    />
                </button>
            </div>
            {onLogout && (
                <div className="border-t border-gray-200 pt-2 flex justify-end">
                    <button type="button" onClick={onLogout} className="text-xs text-gray-600 underline min-h-8 px-2">
                        登出帳號
                    </button>
                </div>
            )}
        </div>
    )
}
