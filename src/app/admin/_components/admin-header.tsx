'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useEffect, useRef, type ReactNode, type RefObject } from 'react'
import MaintenanceBanner from './maintenance-banner'
import AdminNav, { boxPageOf, useNavData, type GridItem } from './admin-nav'
import BoxBar from './box-bar'

// 後台各頁共用的頁首；子頁面的返回連結帶上卡盒代號，回到後台時維持原本選的卡盒
// - 第一行：卡盒功能頁是「目前卡盒」面板（大字代號・狀態・名稱，整塊狀態色，點了可切換卡盒，見 box-bar），
//   功能名稱看下面亮起來的分頁，所以不再另外顯示標題；右上角是上下疊的說明與 ← 後台（跟分頁格子同寬同樣式）
//   其他頁是標題；說明與返回接在下面分頁那一排後面
// - 第二行：各頁的副標題（統計數字等）
// - 下面：導覽（依網址自動顯示卡盒功能或店的功能，見 admin-nav）、各頁自己的按鈕、維護中提醒
// - 整個頁首固定在上方，往下捲時跟著捲動距離逐步收合（不是一下子切換）：
//   收合進度 --p 從 0（完整）到 1（精簡），捲動 0 ～「完整高度 − 精簡高度」之間線性變化，頁首下緣剛好跟內容同步往上
//   卡盒面板：「目前卡盒」與名稱那行收起、代號 30px → 18px、名稱改接在狀態後面；右上角的說明 / 後台淡出收窄
//   其他頁：標題與副標題收起；分頁那排一直都在
//   只改 CSS 變數，不重新渲染；手機設定「減少動態效果」時改成直接切換
// - 頁首是固定定位，前面放一段跟完整頁首一樣高的空白，內容才不會被蓋住
// - 手機打字時頁首改成跟著內容捲走（typing-absolute），不和鍵盤一起夾住輸入框
export function adminHome(code?: string) {
    return code ? `/admin?box=${encodeURIComponent(code)}` : '/admin'
}

// 卡盒功能頁右上角的按鈕（說明、← 後台）：跟下面的分頁格子同樣寬（--cell）、同樣式（圖示在上、兩個字在下），上下疊放
// 店的頁面沒有右上角，說明與返回接在分頁那一排後面（跟卡盒功能頁一樣是 6 格）
const cornerButtonClass =
    'flex flex-1 min-h-0 flex-col items-center justify-center gap-0.5 w-full overflow-hidden whitespace-nowrap rounded-lg text-[11px] leading-none font-medium bg-slate-700 text-slate-100 hover:bg-slate-600'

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
    // 店的頁面：說明與返回接在分頁那一排後面
    const trailing: GridItem[] = [
        { key: 'help', href: '/help#admin', icon: '❓', label: '說明', full: '說明', active: false },
        ...(backHref ? [{ key: 'back', href: backHref, icon: '←', label: backLabel, full: `回${backLabel}`, active: false, fullReload: backFullReload }] : []),
    ]

    const headerRef = useRef<HTMLElement>(null)
    const spacerRef = useRef<HTMLDivElement>(null)
    useCollapsingHeader(headerRef, spacerRef)

    return (
        <>
            <div ref={spacerRef} aria-hidden />
            <header
                ref={headerRef}
                className="fixed top-0 inset-x-0 z-10 bg-slate-800 text-white px-4 pb-3 shadow-md typing-absolute"
                style={{ paddingTop: 'calc(16px - 8px * var(--p, 0))' }}
            >
                {boxPage ? (
                    <div className="flex items-center">
                        {/* 捲動收合後左側滑出緊湊 ← 返回鈕，長列表中段隨時單手回後台 */}
                        {backHref && (
                            <Link
                                href={backHref}
                                title={`回${backLabel}`}
                                aria-label={`回${backLabel}`}
                                className="shrink-0 overflow-hidden flex items-center justify-center h-9 rounded-lg bg-slate-700 text-slate-100 hover:bg-slate-600 font-bold text-base"
                                style={{
                                    width: 'calc(var(--p, 0) * 36px)',
                                    marginRight: 'calc(var(--p, 0) * 8px)',
                                    opacity: 'var(--p, 0)',
                                    pointerEvents: 'auto',
                                }}
                            >
                                ←
                            </Link>
                        )}
                        <div className="flex-1 min-w-0 flex items-center">
                            <h1 className="sr-only">{title}</h1>
                            <BoxBar code={boxPage.code} seg={boxPage.seg} box={nav ? nav.box : undefined} />
                        </div>
                        {/* 右上角：寬度 = 分頁一格（--cell），收合時淡出收窄；不撐高這一行（absolute），高度跟著面板 */}
                        <div
                            className="relative shrink-0"
                            style={{
                                width: 'calc((1 - var(--p, 0)) * var(--cell, 0px))',
                                marginLeft: 'calc((1 - var(--p, 0)) * 12px)',
                                opacity: 'calc(1 - var(--p, 0) * 2)',
                            }}
                        >
                            <div className="absolute inset-0 flex flex-col gap-1">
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
                    </div>
                ) : (
                    <div data-collapse className="scroll-collapse">
                        <h1 className="text-lg font-bold scroll-line">{title}</h1>
                        {subtitle && <p className="text-xs text-slate-300 scroll-line mt-0.5">{subtitle}</p>}
                    </div>
                )}
                {boxPage && subtitle && (
                    <div data-collapse className="scroll-collapse">
                        <p className="text-xs text-slate-300 scroll-line pt-2">{subtitle}</p>
                    </div>
                )}
                <div style={{ marginTop: boxPage ? '8px' : 'calc((1 - var(--p, 0)) * 12px)' }}>
                    <AdminNav pathname={pathname} counts={nav} trailing={boxPage ? [] : trailing} />
                </div>
                {children && <div className="flex flex-wrap gap-2 mt-2">{children}</div>}
                {/* 維護中提醒（貼齊下緣） */}
                <div className="-mx-4 -mb-3 mt-3 empty:hidden">
                    <MaintenanceBanner />
                </div>
            </header>
        </>
    )
}

// 卡盒功能頁完整的分頁數（設定、明細、配卡、定價、露天、退卡）；右上角按鈕寬度照這個算
const FULL_TABS = 6

// 依捲動距離設定頁首的收合進度 --p，並讓前面的空白跟完整頁首一樣高
// - 量測：每個 data-collapse 的自然高度（--h）、分頁一格的寬度（--cell）、完整（--p=0）與精簡（--p=1）的頁首高度
//   （同步把 --p 暫設成 0 / 1 量高度再改回來，中間不會畫出畫面，不會閃）
// - 內容變了（卡盒資料載入、維護提醒出現）或視窗大小變了就重量；捲動只改 --p
function useCollapsingHeader(headerRef: RefObject<HTMLElement | null>, spacerRef: RefObject<HTMLDivElement | null>) {
    useEffect(() => {
        const header = headerRef.current
        const spacer = spacerRef.current
        if (!header || !spacer) return
        const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)')
        let range = 1
        let frame = 0

        const apply = () => {
            frame = 0
            let p = Math.min(1, Math.max(0, window.scrollY / range))
            if (reduceMotion.matches) p = p > 0.5 ? 1 : 0
            header.style.setProperty('--p', p.toFixed(4))
            document.documentElement.style.setProperty('--admin-header-h', `${header.offsetHeight}px`)
        }
        const schedule = () => {
            if (!frame) frame = requestAnimationFrame(apply)
        }
        const measure = () => {
            header.querySelectorAll<HTMLElement>('[data-collapse]').forEach((el) => el.style.setProperty('--h', `${el.scrollHeight}px`))
            // 一格的寬度：照完整的 6 格算（沒有單卡預購的卡盒只有 2 格，照實際一格算右上角會變成半個畫面寬、把卡盒面板擠到疊在一起）
            const nav = header.querySelector('nav')
            if (nav) {
                const gap = parseFloat(getComputedStyle(nav).columnGap) || 0
                header.style.setProperty('--cell', `${Math.min(nav.firstElementChild?.getBoundingClientRect().width ?? 0, (nav.clientWidth - gap * (FULL_TABS - 1)) / FULL_TABS)}px`)
            }
            const prev = header.style.getPropertyValue('--p') || '0'
            header.style.setProperty('--p', '0')
            const full = header.offsetHeight
            header.style.setProperty('--p', '1')
            const compact = header.offsetHeight
            header.style.setProperty('--p', prev)
            range = Math.max(1, full - compact)
            spacer.style.height = `${full}px`
            apply()
        }

        measure()
        // 只看內容（子元素、文字）的變化；--p 寫在 header 的 style 上不算，避免捲動時一直重量
        const mo = new MutationObserver(() => requestAnimationFrame(measure))
        mo.observe(header, { childList: true, subtree: true, characterData: true })
        window.addEventListener('scroll', schedule, { passive: true })
        window.addEventListener('resize', measure)
        reduceMotion.addEventListener('change', apply)
        return () => {
            mo.disconnect()
            if (frame) cancelAnimationFrame(frame)
            window.removeEventListener('scroll', schedule)
            window.removeEventListener('resize', measure)
            reduceMotion.removeEventListener('change', apply)
        }
    }, [headerRef, spacerRef])
}
