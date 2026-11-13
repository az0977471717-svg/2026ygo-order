'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import MaintenanceBanner from './maintenance-banner'
import AdminNav, { boxPageOf, navColumnCount, useNavData, type GridItem } from './admin-nav'
import { useIsAdmin } from './use-role'
import BoxBar from './box-bar'

// 後台各頁共用的頁首；子頁面的返回連結帶上卡盒代號，回到後台時維持原本選的卡盒
// - 第一行：卡盒功能頁是「目前卡盒」面板（大字代號・狀態・名稱，整塊狀態色，點了可切換卡盒，見 box-bar），
//   功能名稱看下面亮起來的分頁，所以不再另外顯示標題；右上角是上下疊的說明與 ← 後台（跟分頁格子同寬同樣式）
//   其他頁是標題；說明與返回接在下面分頁那一排後面
// - 第二行：各頁的副標題（統計數字等）
// - 以上跟著內容捲走；下面固定在上方：導覽（依網址自動顯示卡盒功能或店的功能，見 admin-nav）、各頁自己的按鈕、維護中提醒
//   卡盒功能頁往下捲、面板捲出畫面後，固定的部分多一行精簡的卡盒標示（代號・狀態・名稱，點了可切換）
// - 手機打字時固定的部分也跟著捲走（typing-static），不和鍵盤一起夾住輸入框
export function adminHome(code?: string) {
    return code ? `/admin?box=${encodeURIComponent(code)}` : '/admin'
}

// 卡盒功能頁右上角的按鈕（說明、← 後台）：跟下面的分頁格子同樣寬、同樣式（圖示在上、兩個字在下），上下疊放
// 店的頁面沒有右上角，說明與返回接在分頁那一排後面（跟卡盒功能頁一樣是 6 格）
const cornerButtonClass =
    'flex flex-1 flex-col items-center justify-center gap-0.5 w-full rounded-lg py-1.5 text-[11px] leading-none font-medium bg-slate-700 text-slate-100 hover:bg-slate-600'

function CornerLabel({ icon, label }: { icon: string; label: string }) {
    return (
        <>
            <span aria-hidden className="text-base leading-none">
                {icon}
            </span>
            <span>{label}</span>
        </>
    )
}

export default function AdminHeader({
    title,
    subtitle,
    backHref,
    backLabel = '後台',
    backFullReload = false,
    children,
}: {
    title: ReactNode
    subtitle?: ReactNode
    backHref?: string
    backLabel?: string // 返回按鈕的兩個字（圖示固定是 ←）
    backFullReload?: boolean // 返回時整頁載入（後台首頁回前台：一定看到最新的大廳）
    children?: ReactNode
}) {
    const pathname = usePathname()
    const boxPage = boxPageOf(pathname)
    const nav = useNavData(boxPage?.code ?? null)
    // 卡盒功能頁：第一行跟下面的分頁切成同樣的欄數，左邊佔前面幾格，最後一格放上下疊的說明 / 返回按鈕
    const cols = navColumnCount(pathname, useIsAdmin())
    // 店的頁面：說明與返回接在分頁那一排後面
    const trailing: GridItem[] = [
        { key: 'help', href: '/help#admin', icon: '❓', label: '說明', full: '說明', active: false },
        ...(backHref ? [{ key: 'back', href: backHref, icon: '←', label: backLabel, full: `回${backLabel}`, active: false, fullReload: backFullReload }] : []),
    ]

    // 上半部（卡盒面板 / 標題、副標題）捲出畫面了沒：捲出後固定的那一條多一行精簡的卡盒標示
    const topRef = useRef<HTMLDivElement>(null)
    const [scrolledPast, setScrolledPast] = useState(false)
    useEffect(() => {
        const el = topRef.current
        if (!el) return
        const io = new IntersectionObserver(([entry]) => setScrolledPast(!entry.isIntersecting))
        io.observe(el)
        return () => io.disconnect()
    }, [])

    return (
        <>
            {/* 上半部：跟著內容捲走（短的手機上不佔畫面）；標題與按鈕分兩行，避免手機上擠在一起 */}
            <header ref={topRef} className="bg-slate-800 text-white px-4 pt-4 pb-1">
                {boxPage ? (
                    <div className="grid gap-1" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
                        <div className="min-w-0 flex items-center pr-2" style={{ gridColumn: `span ${cols - 1}` }}>
                            <h1 className="sr-only">{title}</h1>
                            <BoxBar code={boxPage.code} seg={boxPage.seg} box={nav ? nav.box : undefined} />
                        </div>
                        <div className="flex flex-col gap-1">
                            <Link href="/help#admin" title="說明" className={cornerButtonClass}>
                                <CornerLabel icon="❓" label="說明" />
                            </Link>
                            {backHref && (
                                <Link href={backHref} title={`回${backLabel}`} className={cornerButtonClass}>
                                    <CornerLabel icon="←" label={backLabel} />
                                </Link>
                            )}
                        </div>
                    </div>
                ) : (
                    <h1 className="text-lg font-bold scroll-line">{title}</h1>
                )}
                {subtitle && <p className={`text-xs text-slate-300 scroll-line ${boxPage ? 'mt-2' : 'mt-0.5'}`}>{subtitle}</p>}
            </header>
            {/* 下半部：固定在上方（手機打字時改成跟著捲走，typing-static，見 _components/typing-watcher） */}
            <div className="bg-slate-800 text-white px-4 pt-2 pb-3 shadow-md sticky top-0 z-10 typing-static space-y-2">
                {boxPage && scrolledPast && (
                    <BoxBar code={boxPage.code} seg={boxPage.seg} box={nav ? nav.box : undefined} compact />
                )}
                <AdminNav pathname={pathname} counts={nav} trailing={boxPage ? [] : trailing} />
                {children && <div className="flex flex-wrap gap-2">{children}</div>}
                {/* 維護中提醒（貼齊下緣） */}
                <div className="-mx-4 -mb-3 empty:hidden">
                    <MaintenanceBanner />
                </div>
            </div>
        </>
    )
}
