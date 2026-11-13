import Link from 'next/link'
import type { ReactNode } from 'react'
import MaintenanceBanner from './maintenance-banner'
import AdminNav from './admin-nav'

// 後台各頁共用的頁首；子頁面的返回連結帶上卡盒代號，回到後台時維持原本選的卡盒
// 標題列右邊是「← 後台」；下面一排是導覽（依網址自動顯示卡盒功能或店的功能，見 admin-nav）；再下面是各頁自己的按鈕
export function adminHome(code?: string) {
    return code ? `/admin?box=${encodeURIComponent(code)}` : '/admin'
}

export default function AdminHeader({
    title,
    subtitle,
    backHref,
    backLabel = '← 後台',
    corner,
    children,
}: {
    title: ReactNode
    subtitle?: ReactNode
    backHref?: string
    backLabel?: string
    corner?: ReactNode // 標題列右邊、沒有返回連結時放的按鈕（後台首頁的「前台」）
    children?: ReactNode
}) {
    return (
        // 標題與按鈕分兩行，避免手機上擠在一起
        <header className="bg-slate-800 text-white p-4 shadow-md sticky top-0 z-10">
            <div className="flex items-start gap-3">
                <div className="flex-1 min-w-0">
                    <h1 className="text-lg font-bold scroll-line">{title}</h1>
                    {subtitle && <p className="text-xs text-slate-300 scroll-line">{subtitle}</p>}
                </div>
                {backHref ? (
                    <Link href={backHref} className="shrink-0 text-xs bg-slate-700 px-3 py-1.5 rounded font-medium hover:bg-slate-600">
                        {backLabel}
                    </Link>
                ) : (
                    corner && <div className="shrink-0">{corner}</div>
                )}
            </div>
            <div className="mt-3">
                <AdminNav />
            </div>
            {children && <div className="flex flex-wrap gap-2 mt-2">{children}</div>}
            {/* 維護中提醒（貼齊頁首下緣） */}
            <div className="-mx-4 -mb-4 mt-3 empty:hidden">
                <MaintenanceBanner />
            </div>
        </header>
    )
}
