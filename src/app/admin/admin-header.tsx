import Link from 'next/link'
import type { ReactNode } from 'react'
import MaintenanceBanner from './maintenance-banner'

// 後台各頁共用的頁首；子頁面的返回連結帶上卡盒代號，回到後台時維持原本選的卡盒
export function adminHome(code?: string) {
    return code ? `/admin?box=${encodeURIComponent(code)}` : '/admin'
}

export default function AdminHeader({
    title,
    subtitle,
    backHref,
    backLabel = '← 後台',
    children,
}: {
    title: ReactNode
    subtitle?: ReactNode
    backHref?: string
    backLabel?: string
    children?: ReactNode
}) {
    return (
        // 標題與按鈕分兩行，避免手機上擠在一起
        <header className="bg-slate-800 text-white p-4 shadow-md sticky top-0 z-10">
            <div className="min-w-0">
                <h1 className="text-lg font-bold scroll-line">{title}</h1>
                {subtitle && <p className="text-xs text-slate-300 scroll-line">{subtitle}</p>}
            </div>
            <div className="flex flex-wrap gap-2 mt-3">
                {children}
                {backHref && (
                    <Link href={backHref} className="text-xs bg-slate-700 px-3 py-1.5 rounded font-medium hover:bg-slate-600">
                        {backLabel}
                    </Link>
                )}
            </div>
            {/* 維護中提醒（貼齊頁首下緣） */}
            <div className="-mx-4 -mb-4 mt-3 empty:hidden">
                <MaintenanceBanner />
            </div>
        </header>
    )
}
