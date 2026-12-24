'use client'

import { CodeTag } from '@/app/_components/code-tag'
import { useState, useEffect, useRef } from 'react'
import LobbyBoxPreorders, { loadLobbyBoxSales } from './lobby-box-preorders'
import type { LobbyBoxSale } from '@/lib/box-preorder/player-view'
import Link from 'next/link'
import { isNotYetOpen } from '@/lib/box/box-status'
import { isAdmin, isStaff } from '@/lib/core/roles'
import { lobbyStatus, needsCheckout, summarizeTodo, type MyOrderRow, type ProgressTone } from '@/lib/order/my-todo'
import PlayerNav from './_components/player-nav'
import { loadMeResult, type Me } from '@/lib/core/me'
import type { LobbyBox } from '@/lib/box/catalog'
import MemberNotice from './member-notice'
import { closingSoonText, groupLobbyBoxes, msUntilLobbyRefresh, type LobbySectionKey } from './lobby-sections'
import { useRouter } from 'next/navigation'
import { useRefreshOnReturn } from './_components/use-refresh-on-return'

// 卡盒依群友能做什麼分區（預購 / 現貨 / 配卡中），有兩區以上時標題列有快速跳轉
// 說明、我的訂單、後台在底部導覽（player-nav）；已核准的會員資料與登出在「我的訂單」

// 大廳：卡盒列表由伺服器預先渲染並快取（page.tsx），打開就看得到
// 登入狀態、我訂了幾張，以及依「現在時間」判斷的狀態與日期，等瀏覽器載入後才顯示，
// 避免伺服器與瀏覽器渲染結果不同
// 尚未開放的卡盒不列出（群友看到按不了會以為壞了）：載入前依快取當下判斷，載入後依現在時間，
// 開放時間一到自動出現（不用重新整理）

// 我的訂單：各卡盒的訂單（卡盒卡片上「我的狀態」那一行），與要動手的卡盒數（底部導覽「我的訂單」上的紅色數字）
async function loadMyOrders(): Promise<{ ok: boolean; rows: Record<string, MyOrderRow>; actionBoxes: number }> {
    try {
        const res = await fetch('/api/my/orders')
        if (!res.ok) return { ok: false, rows: {}, actionBoxes: 0 }
        const data = await res.json()
        if (!data.success) return { ok: false, rows: {}, actionBoxes: 0 }
        const orders: MyOrderRow[] = data.orders
        // 整盒預購要結帳的也算一盒要動手的
        const boxCheckout = (data.boxOrders ?? []).filter((b: { needsCheckout: boolean }) => b.needsCheckout).length
        return {
            ok: true,
            rows: lobbyRows(orders),
            actionBoxes: summarizeTodo(orders).actionBoxes + boxCheckout,
        }
    } catch (e) {
        console.error(e)
        return { ok: false, rows: {}, actionBoxes: 0 }
    }
}

// 每盒一列「我的狀態」：同一盒有預購和群內現貨訂單時，要動手（待結帳）的那張優先，其次是前面的（預購）
function lobbyRows(orders: MyOrderRow[]) {
    const rows: Record<string, MyOrderRow> = {}
    for (const o of orders) {
        if (o.orderedQty === 0) continue
        const cur = rows[o.box.code]
        if (!cur || (!needsCheckout(cur) && needsCheckout(o))) rows[o.box.code] = o
    }
    return rows
}
// 現貨區卡盒的剩餘張數（群內現貨，即時）：{ 卡盒代號: { total, byRarity } }
type LeftoverInfo = Record<string, { total: number; byRarity: [string, number][] }>
async function loadLeftovers(): Promise<LeftoverInfo> {
    try {
        const data = await (await fetch('/api/lobby/leftovers')).json()
        return data.success ? data.leftovers : {}
    } catch (e) {
        console.error(e)
        return {}
    }
}

// 「我的狀態」那一行的顏色：要動手的橘紅（朱紅印章底）
const TONE_CLASS: Record<ProgressTone, string> = {
    action: 'bg-orange-50 text-orange-800 border border-orange-200 font-bold hover:bg-orange-100',
    open: 'bg-emerald-50 text-emerald-800 hover:bg-emerald-100',
    wait: 'bg-gray-50 text-gray-700 hover:bg-gray-100',
    done: 'bg-emerald-50 text-emerald-800 hover:bg-emerald-100',
}

// 截單時間（依瀏覽器時區）：12/10 23:59
const fmtClose = (iso: string) =>
    new Date(iso).toLocaleString('zh-TW', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })

export default function Lobby({ boxes }: { boxes: LobbyBox[] }) {
    const [ready, setReady] = useState(false)
    const [me, setMe] = useState<Me | null>(null)
    const [loadError, setLoadError] = useState(false)
    const [reloadKey, setReloadKey] = useState(0)
    const [loginError, setLoginError] = useState<string | null>(null)
    const [myRows, setMyRows] = useState<Record<string, MyOrderRow>>({})
    const [leftovers, setLeftovers] = useState<LeftoverInfo | null>(null)
    // 整盒預購（即時資料）
    const [boxSales, setBoxSales] = useState<LobbyBoxSale[]>([])
    const [brokenCovers, setBrokenCovers] = useState<Set<string>>(() => new Set())
    const markBrokenCover = (url: string) => setBrokenCovers((prev) => (prev.has(url) ? prev : new Set(prev).add(url)))
    // 配卡中、自己沒訂的卡盒收成一行，點了才展開
    const [showOthers, setShowOthers] = useState(false)
    const [actionBoxes, setActionBoxes] = useState(0)
    // 判斷階段用的現在時間；瀏覽器載入後才有，開放 / 截單時間到時更新
    const [now, setNow] = useState<Date | null>(null)

    useEffect(() => {
        let ignore = false
        // 立刻更新時間與登入錯誤（不等 /api/me 串行請求），讀完 loginError 順手清掉網址參數避免重整殘留
        const url = new URL(window.location.href)
        const err = url.searchParams.get('loginError')
        if (err) {
            url.searchParams.delete('loginError')
            window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash)
        }
        Promise.resolve().then(() => {
            if (ignore) return
            if (err) setLoginError(err)
            setNow(new Date())
        })

        loadMeResult().then(async (res) => {
            if (ignore) return
            if (!res.ok) {
                setLoadError(true)
                setReady(true)
                return
            }
            setLoadError(false)
            setMe(res.user)
            if (res.user?.status === 'APPROVED') {
                const mine = await loadMyOrders()
                if (ignore) return
                if (!mine.ok) setLoadError(true)
                else {
                    setMyRows(mine.rows)
                    setActionBoxes(mine.actionBoxes)
                }
            }
            setReady(true)
        })
        loadLobbyBoxSales().then((list) => {
            if (!ignore) setBoxSales(list)
        })
        if (boxes.some((b) => b.shopOpenAt)) {
            loadLeftovers().then((l) => {
                if (!ignore) setLeftovers(l)
            })
        }
        return () => {
            ignore = true
        }
    }, [boxes, reloadKey])

    // 切到背景一陣子再回來：重抓卡盒清單（伺服器端快取）與我的訂單
    const router = useRouter()
    useRefreshOnReturn(() => {
        router.refresh()
        setNow(new Date())
        setReloadKey((k) => k + 1)
    })

    // 開放 / 截單時間到時更新現在時間：尚未開放的卡盒自動出現、截單的卡盒自動換到配卡中；
    // 離截單 2 小時內的倒數每分鐘更新
    useEffect(() => {
        if (!now) return
        const ms = msUntilLobbyRefresh(boxes, now)
        if (ms === null) return
        const timer = setTimeout(() => setNow(new Date()), ms + 500)
        return () => clearTimeout(timer)
    }, [boxes, now])

    const visibleBoxes = boxes.filter((box) => (now ? !isNotYetOpen(box, now) : !box.notYetWhenCached))
    // 分區依現在時間；載入前依快取當下的時間（與伺服器渲染一致）
    const sections = groupLobbyBoxes(visibleBoxes, now ?? new Date(boxes[0]?.cachedAt ?? 0))

    // 快速跳轉：捲到該區標題，扣掉固定在上方的標題列高度
    const headerRef = useRef<HTMLElement>(null)
    const jumpTo = (key: LobbySectionKey) => {
        const el = document.getElementById(`section-${key}`)
        if (!el) return
        const offset = (headerRef.current?.offsetHeight ?? 0) + 8
        window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - offset, behavior: 'smooth' })
    }

    // 大廳有開放預購、現貨或喊單中的整盒時，頁首印章顯示「開團中」
    const hasActiveOpen = sections.some((s) => s.key === 'OPEN' || s.key === 'LEFTOVER') || boxSales.some((b) => b.phase === 'OPEN')

    return (
        <main className="min-h-screen bg-gray-100 pb-24 text-gray-800">
            {/* 和風靛藍暖簾頁首：原創極簡圓形家紋＋標題＋朱紅印章＋分區跳轉；說明、我的訂單、後台在底部導覽 */}
            <header ref={headerRef} className="washi-noren px-4 pt-4 pb-3 sticky top-0 z-10 typing-static">
                <div className="max-w-md mx-auto">
                    <div className="flex items-center justify-between gap-3">
                        <div className="flex items-center gap-2.5 min-w-0">
                            {/* 原創極簡和風圓徽（圓環＋卡牌輪廓＋星芒） */}
                            <svg
                                aria-hidden
                                viewBox="0 0 36 36"
                                className="w-9 h-9 shrink-0 text-white opacity-90"
                                fill="none"
                                stroke="currentColor"
                                strokeWidth="1.5"
                            >
                                <circle cx="18" cy="18" r="15.5" />
                                <rect x="12.5" y="9.5" width="11" height="17" rx="1.8" />
                                <path d="M18 13.5l1.1 3.4 3.4 1.1-3.4 1.1-1.1 3.4-1.1-3.4-3.4-1.1 3.4-1.1z" fill="currentColor" stroke="none" />
                            </svg>
                            <div className="min-w-0">
                                <h1 className="text-lg font-black scroll-line tracking-wide text-white">遊戲王群組團購大廳</h1>
                                <p className="text-xs washi-noren-sub scroll-line">選卡預購、湊整盒，或直接搶現貨</p>
                            </div>
                        </div>
                        <span
                            aria-hidden
                            className="washi-stamp shrink-0 rounded px-1.5 py-1 text-[10px] font-black leading-tight tracking-wider text-center"
                        >
                            {hasActiveOpen ? (
                                <>
                                    開團
                                    <br />
                                    中
                                </>
                            ) : (
                                <>
                                    整理
                                    <br />
                                    中
                                </>
                            )}
                        </span>
                    </div>
                    {sections.length > 1 && (
                        <nav className="flex gap-2 mt-3 overflow-x-auto" aria-label="跳到分區">
                            {sections.map((s) => (
                                <button
                                    key={s.key}
                                    type="button"
                                    onClick={() => jumpTo(s.key)}
                                    className="washi-noren-chip shrink-0 flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-full font-medium"
                                >
                                    <span className={`w-2 h-2 rounded-full ${s.dot}`} />
                                    {s.short} {s.boxes.length}
                                </button>
                            ))}
                        </nav>
                    )}
                </div>
            </header>

            <div className="max-w-md mx-auto p-4 space-y-4">
                {loginError && (
                    <div className="bg-red-50 border border-red-200 text-red-700 text-sm p-3 rounded-lg">{loginError}</div>
                )}
                {loadError && (
                    <div className="bg-amber-50 border border-amber-300 text-amber-900 text-sm p-3 rounded-lg flex items-center justify-between gap-2">
                        <span>網路不穩，載入個人狀態或訂單失敗。</span>
                        <button
                            type="button"
                            onClick={() => {
                                setLoadError(false)
                                setReloadKey((k) => k + 1)
                            }}
                            className="shrink-0 bg-white border border-amber-400 px-3 py-1.5 rounded-lg text-xs font-bold"
                        >
                            重試
                        </button>
                    </div>
                )}
                {/* 未登入、待審核、停用才提示（載入失敗時不誤顯示「請先登入」）；已核准的會員資料在「我的訂單」 */}
                {ready && !loadError && me?.status !== 'APPROVED' && <MemberNotice me={me} />}
                <LobbyBoxPreorders boxes={boxSales} />
                {visibleBoxes.length === 0 ? (
                    boxSales.length > 0 ? null : (
                    <div className="bg-white p-6 rounded-xl shadow-sm text-center space-y-4">
                        <p className="text-sm text-gray-600">目前尚無開放中的卡盒資料。</p>
                        {/* 管理員：直接去加入型錄（要賣到後台首頁「賣這盒」；單卡預購公開且到了開放時間才會出現在大廳） */}
                        {isAdmin(me) && (
                            <Link
                                href="/admin/boxes/new"
                                className="inline-block bg-slate-800 text-white px-4 py-2 rounded-lg font-medium text-sm hover:bg-slate-900"
                            >
                                ＋ 加入型錄
                            </Link>
                        )}
                    </div>
                    )
                ) : (
                    sections.map((section) => (
                        <section key={section.key} id={`section-${section.key}`} className="space-y-3">
                            <h2 className="flex items-center gap-2 text-sm font-bold text-gray-700 pt-2 px-1">
                                <span className={`w-2.5 h-2.5 rounded-full ${section.dot}`} />
                                {section.title}
                                <span className="text-xs font-normal text-gray-600">{section.boxes.length}</span>
                            </h2>
                            {/* 配卡中：只列自己有訂的，沒訂的收在下面一行 */}
                            {(section.key === 'PAUSED' ? section.boxes.filter((b) => myRows[b.code]) : section.boxes).map((box) => {
                                const isOpen = section.key === 'OPEN'
                                const isLeftover = section.key === 'LEFTOVER'
                                const isPaused = section.key === 'PAUSED'
                                const soon = isOpen && now ? closingSoonText(box, now) : null
                                // 狀態小標籤：預購中標截單時間（快截單變紅）；日期依瀏覽器時區，載入後才顯示
                                const tag = isOpen
                                    ? {
                                          text: soon ?? (now ? `${fmtClose(box.closeAt)} 截單` : '預購中'),
                                          className: soon ? 'bg-red-100 text-red-700' : 'bg-emerald-50 text-emerald-700',
                                      }
                                    : isLeftover
                                      ? { text: '現貨・先搶先得', className: 'bg-orange-100 text-orange-800' }
                                      : { text: '已截單・店長配卡中', className: 'bg-gray-100 text-gray-600' }
                                return (
                                    <div key={box.id} className="bg-white p-4 rounded-2xl shadow-sm border border-gray-200 space-y-3">
                                        <div className="flex items-center justify-between gap-2">
                                            <span className={`text-[11px] font-bold px-2 py-0.5 rounded-md ${tag.className}`}>{tag.text}</span>
                                            {!box.itemMode && <CodeTag code={box.code} className="text-gray-600" />}
                                        </div>
                                        <div className="flex items-center gap-3">
                                            <div className="flex-1 min-w-0 space-y-2">
                                                <h3 className="text-lg font-bold leading-snug">{box.name}</h3>
                                                {/* 剩卡：還剩幾張、各稀有度幾張（即時，載入後才顯示） */}
                                                {isLeftover && leftovers?.[box.code] && (
                                                    <p className="text-xs text-orange-800">
                                                        {leftovers[box.code].total === 0 ? (
                                                            '目前沒有現貨'
                                                        ) : (
                                                            <>
                                                                <strong>剩 {leftovers[box.code].total} 張</strong>{' '}
                                                                <span className="text-gray-600">
                                                                    {leftovers[box.code].byRarity.map(([r, n]) => `${r} ${n}`).join('・')}
                                                                </span>
                                                            </>
                                                        )}
                                                    </p>
                                                )}
                                            </div>
                                            {box.coverImageUrl && !brokenCovers.has(box.coverImageUrl) && (
                                                <div className="w-[62px] h-[104px] shrink-0 rounded-lg border border-gray-200 bg-white overflow-hidden shadow-sm">
                                                    {/* 封面圖在 R2 外部網址，不走 next/image 圖片優化 */}
                                                    {/* eslint-disable-next-line @next/next/no-img-element */}
                                                    <img
                                                        src={box.coverImageUrl}
                                                        alt={`${box.name} 封面`}
                                                        loading="lazy"
                                                        onError={() => markBrokenCover(box.coverImageUrl!)}
                                                        className="w-full h-full object-cover"
                                                    />
                                                </div>
                                            )}
                                        </div>
                                        {/* 我的狀態：依階段講現在要做什麼（lib/order/my-todo lobbyStatus），都連到這盒的我的訂單 */}
                                        {myRows[box.code] && now && (() => {
                                            const st = lobbyStatus(myRows[box.code], now)
                                            return (
                                                <Link
                                                    href={`/orders/${encodeURIComponent(box.code)}`}
                                                    className={`flex items-center justify-between gap-2 text-sm px-3 py-2 rounded-lg ${TONE_CLASS[st.tone]}`}
                                                >
                                                    <span>{st.text}</span>
                                                    <span className="text-xs font-bold shrink-0">{st.link}</span>
                                                </Link>
                                            )
                                        })()}
                                        {/* 預購用靛藍實心；有現貨用朱紅實心並帶張數；已售完／配卡中灰色框 */}
                                        {(() => {
                                            const stockTotal = leftovers?.[box.code]?.total
                                            const emptyLeftover = isLeftover && stockTotal === 0
                                            return (
                                                <Link
                                                    href={`/box/${encodeURIComponent(box.code)}`}
                                                    className={`block text-center py-2.5 rounded-xl font-bold text-sm ${
                                                        isOpen
                                                            ? 'bg-emerald-700 text-white hover:bg-emerald-800'
                                                            : isPaused || emptyLeftover
                                                              ? 'border-2 border-gray-300 text-gray-600 hover:bg-gray-50'
                                                              : 'bg-orange-600 text-white hover:bg-orange-700'
                                                    }`}
                                                >
                                                    {emptyLeftover
                                                        ? '查看卡盒'
                                                        : isLeftover
                                                          ? stockTotal !== undefined
                                                              ? `去搶現貨（剩 ${stockTotal} 張）`
                                                              : '去搶現貨'
                                                          : isPaused
                                                            ? '查看卡盒'
                                                            : '挑卡預購'}
                                                </Link>
                                            )
                                        })()}
                                    </div>
                                )
                            })}
                            {section.key === 'PAUSED' &&
                                (() => {
                                    const others = section.boxes.filter((b) => !myRows[b.code])
                                    if (others.length === 0) return null
                                    const hasMine = others.length < section.boxes.length
                                    return (
                                        <div className="bg-white rounded-2xl shadow-sm px-4">
                                            <button
                                                type="button"
                                                onClick={() => setShowOthers((v) => !v)}
                                                aria-expanded={showOthers}
                                                className="w-full flex items-center justify-between gap-2 py-3 text-sm text-gray-600"
                                            >
                                                <span>
                                                    {hasMine ? '另有' : '共'} <strong>{others.length}</strong> 盒配卡中{me && !loadError ? '（你沒有訂）' : ''}
                                                </span>
                                                <span className="text-xs shrink-0">{showOthers ? '收起 ▲' : '展開 ▼'}</span>
                                            </button>
                                            {showOthers &&
                                                others.map((b) => (
                                                    <Link
                                                        key={b.id}
                                                        href={`/box/${encodeURIComponent(b.code)}`}
                                                        className="flex items-center justify-between gap-2 py-2.5 border-t border-gray-100 text-sm"
                                                    >
                                                        <span className="min-w-0 flex items-center gap-1.5">
                                                            <strong className="truncate">{b.name}</strong>
                                                            {!b.itemMode && <CodeTag code={b.code} className="text-gray-600" />}
                                                        </span>
                                                        <span className="text-xs text-gray-600 shrink-0">看卡表 →</span>
                                                    </Link>
                                                ))}
                                        </div>
                                    )
                                })()}
                        </section>
                    ))
                )}
            </div>

            <footer className="text-center text-xs text-gray-600 space-x-3">
                <Link href="/privacy" className="hover:underline">隱私權政策</Link>
                <Link href="/terms" className="hover:underline">使用條款</Link>
            </footer>
            <PlayerNav active="lobby" staff={isStaff(me)} badge={actionBoxes} />
        </main>
    )
}