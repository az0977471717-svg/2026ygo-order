'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useEffect, useRef, type ReactNode, type RefObject } from 'react'
import MaintenanceBanner from './maintenance-banner'
import AdminNav, { boxPageOf, useNavData } from './admin-nav'
import BoxBar from './box-bar'

// 後台各頁共用的頁首；子頁面的返回連結帶上卡盒 / 周邊代號，回到總覽時維持原本選的項目
// - 第一行：卡盒 / 周邊功能頁左邊常駐 36px「←」返回總覽、中間是「目前卡盒 / 周邊」面板（見 box-bar）、右上角只留「❓ 說明」
//   其他頁是標題；說明與返回接在下面分頁那一排後面
// - 兩態收合（不再每格捲動重算）：往下滑超過 48px 切為收合（--p = 1），回到頂端（< 16px）展開（--p = 0），由 CSS 做過場；
//   捲動途中狀態不變時零 DOM 讀寫，--admin-header-h 只在切換狀態或版面量測時更新一次
// - 頁首是固定定位，前面放一段跟完整頁首一樣高的空白，內容才不會被蓋住
// - 手機打字時頁首改成跟著內容捲走（typing-absolute），不和鍵盤一起夾住輸入框
export function adminHome(code?: string) {
    return code ? `/admin?box=${encodeURIComponent(code)}` : '/admin'
}

// 卡盒 / 周邊功能頁右上角的「❓ 說明」按鈕：跟下面的分頁格子同寬（--cell）、同樣式
const cornerButtonClass =
    'flex flex-1 min-h-0 flex-col items-center justify-center gap-1 w-full h-full overflow-hidden whitespace-nowrap rounded-lg text-xs leading-none font-medium bg-slate-700 text-slate-100 hover:bg-slate-600'

function CornerLabel({ icon, label }: { icon: string; label: string }) {
    return (
        <>
            <span aria-hidden className="text-lg leading-none">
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
    backLabel,
    backFullReload = false,
    children,
}: {
    title: ReactNode
    subtitle?: ReactNode
    backHref?: string
    backLabel?: string // 返回按鈕名稱（圖示固定是 ←）；功能頁預設「總覽」，其他頁預設「清單」
    backFullReload?: boolean // 返回時整頁載入（後台首頁回前台：一定看到最新的大廳）
    children?: ReactNode
}) {
    const pathname = usePathname()
    const boxPage = boxPageOf(pathname)
    const nav = useNavData(boxPage?.code ?? null)
    const resolvedBackLabel = backLabel ?? (boxPage ? '總覽' : '清單')
    const BackTag = backFullReload ? 'a' : Link

    const headerRef = useRef<HTMLElement>(null)
    const spacerRef = useRef<HTMLDivElement>(null)
    useCollapsingHeader(headerRef, spacerRef)

    return (
        <>
            <div ref={spacerRef} aria-hidden />
            <header
                ref={headerRef}
                className="fixed top-0 inset-x-0 z-10 bg-slate-800 text-white px-4 pb-3 shadow-md typing-absolute header-anim"
                style={{ paddingTop: 'calc(16px - 8px * var(--p, 0))' }}
            >
                {boxPage ? (
                    <div className="flex items-center">
                        {/* 左側返回鈕常駐顯示：一進頁面就能單手回到這盒／這個周邊型錄的總覽；跟著頁首收合從 36px 縮到 28px */}
                        {backHref && (
                            <Link
                                href={backHref}
                                title={`回${resolvedBackLabel}`}
                                aria-label={`回${resolvedBackLabel}`}
                                className="header-anim shrink-0 mr-2 flex items-center justify-center rounded-lg bg-slate-700 text-slate-100 hover:bg-slate-600 font-bold"
                                style={{ width: 'calc(36px - 8px * var(--p, 0))', height: 'calc(36px - 8px * var(--p, 0))', fontSize: 'calc(16px - 2px * var(--p, 0))' }}
                            >
                                ←
                            </Link>
                        )}
                        <div className="flex-1 min-w-0 flex items-center">
                            <h1 className="sr-only">{title}</h1>
                            <BoxBar code={boxPage.code} seg={boxPage.seg} box={nav ? nav.box : undefined} />
                        </div>
                        {/* 右上角只留「❓ 說明」：展開時獨佔整格，收合時淡出收窄 */}
                        <div
                            className="relative shrink-0 self-stretch overflow-hidden header-anim"
                            style={{
                                width: 'calc((1 - var(--p, 0)) * var(--cell, 0px))',
                                marginLeft: 'calc((1 - var(--p, 0)) * 8px)',
                                opacity: 'calc(1 - var(--p, 0))',
                            }}
                        >
                            <div className="absolute inset-0 flex">
                                <Link href="/help#admin" title="說明" className={cornerButtonClass}>
                                    <CornerLabel icon="❓" label="說明" />
                                </Link>
                            </div>
                        </div>
                    </div>
                ) : (
                    <div>
                        {/* 全店頁首與卡盒頁對齊：左上固定返回／離開，右上固定 ❓ 說明，下方分頁列只放後台功能 */}
                        <div className="flex items-center gap-2">
                            {backHref && (
                                <BackTag
                                    href={backHref}
                                    title={`回${resolvedBackLabel}`}
                                    aria-label={`回${resolvedBackLabel}`}
                                    className="shrink-0 inline-flex items-center gap-1 h-9 px-2.5 rounded-lg bg-slate-700 text-slate-100 hover:bg-slate-600 text-xs font-bold whitespace-nowrap"
                                >
                                    <span aria-hidden>←</span>
                                    <span>{resolvedBackLabel}</span>
                                </BackTag>
                            )}
                            <h1 className="flex-1 min-w-0 text-base sm:text-lg font-bold truncate text-center">{title}</h1>
                            <Link
                                href="/help#admin"
                                title="後台說明"
                                aria-label="後台說明"
                                className="shrink-0 w-9 h-9 rounded-lg bg-slate-700 text-slate-100 hover:bg-slate-600 flex items-center justify-center text-sm"
                            >
                                ❓
                            </Link>
                        </div>
                        {subtitle && (
                            <div data-collapse className="scroll-collapse">
                                <p className="text-xs text-slate-300 scroll-line pt-1.5 text-center">{subtitle}</p>
                            </div>
                        )}
                    </div>
                )}
                {boxPage && subtitle && (
                    <div data-collapse className="scroll-collapse">
                        <p className="text-xs text-slate-300 scroll-line pt-2">{subtitle}</p>
                    </div>
                )}
                <div className="header-anim" style={{ marginTop: boxPage ? '8px' : 'calc(10px - 2px * var(--p, 0))' }}>
                    <AdminNav pathname={pathname} counts={nav} />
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
// 兩態切換的遲滯閾值：往下滑超過 48px 收合，回到頂端 16px 內展開（避免在邊界反覆跳動）
const ENTER_COMPACT_Y = 48
const EXIT_COMPACT_Y = 16

// 兩態收合頁首：只在載入、視窗變動、內容變動時預量展開與收合高度；
// 捲動時只比較 scrollY 與閾值，狀態沒變直接 return（零重排、零 DOM 讀寫）
function useCollapsingHeader(headerRef: RefObject<HTMLElement | null>, spacerRef: RefObject<HTMLDivElement | null>) {
    useEffect(() => {
        const header = headerRef.current
        const spacer = spacerRef.current
        if (!header || !spacer) return
        let fullH = 0
        let compactH = 0
        let compact = window.scrollY > ENTER_COMPACT_Y

        const commitState = () => {
            header.style.setProperty('--p', compact ? '1' : '0')
            header.toggleAttribute('data-compact', compact)
            document.documentElement.style.setProperty('--admin-header-h', `${compact ? compactH : fullH}px`)
        }

        const onScroll = () => {
            const y = window.scrollY
            const next = compact ? y >= EXIT_COMPACT_Y : y > ENTER_COMPACT_Y
            if (next === compact) return
            compact = next
            commitState()
        }

        const measure = () => {
            header.dataset.measuring = '1'
            header.querySelectorAll<HTMLElement>('[data-collapse]').forEach((el) => el.style.setProperty('--h', `${el.scrollHeight}px`))
            const nav = header.querySelector('nav')
            if (nav) {
                const gap = parseFloat(getComputedStyle(nav).columnGap) || 0
                header.style.setProperty(
                    '--cell',
                    `${Math.min(nav.firstElementChild?.getBoundingClientRect().width ?? 0, (nav.clientWidth - gap * (FULL_TABS - 1)) / FULL_TABS)}px`
                )
            }
            header.style.setProperty('--p', '0')
            fullH = header.offsetHeight
            header.style.setProperty('--p', '1')
            compactH = header.offsetHeight
            spacer.style.height = `${fullH}px`
            compact = window.scrollY > ENTER_COMPACT_Y
            commitState()
            // 等一幀後再恢復過場動畫，避免初次量測就觸發過場
            requestAnimationFrame(() => {
                delete header.dataset.measuring
            })
        }

        measure()
        let measureRaf = 0
        const scheduleMeasure = () => {
            if (measureRaf) return
            measureRaf = requestAnimationFrame(() => {
                measureRaf = 0
                measure()
            })
        }
        // 只監聽 DOM 結構與文字變化，不監聽 style / attribute，避免切換 --p 時重複觸發
        const mo = new MutationObserver(scheduleMeasure)
        mo.observe(header, { childList: true, subtree: true, characterData: true })
        window.addEventListener('scroll', onScroll, { passive: true })
        window.addEventListener('resize', scheduleMeasure)
        return () => {
            mo.disconnect()
            if (measureRaf) cancelAnimationFrame(measureRaf)
            window.removeEventListener('scroll', onScroll)
            window.removeEventListener('resize', scheduleMeasure)
        }
    }, [headerRef, spacerRef])
}
