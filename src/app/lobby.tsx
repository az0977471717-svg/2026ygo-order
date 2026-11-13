'use client'

import { useState, useEffect, useRef } from 'react'
import Link from 'next/link'
import { isNotYetOpen } from '@/lib/box/box-status'
import { isAdmin, isStaff } from '@/lib/core/roles'
import { loadMe, type Me } from '@/lib/core/me'
import type { LobbyBox } from '@/lib/box/catalog'
import MemberNotice from './member-notice'
import { closingSoonText, groupLobbyBoxes, msUntilLobbyRefresh, type LobbySectionKey } from './lobby-sections'

// 卡盒依群友能做什麼分區（預購 / 截單後加購 / 剩卡加購 / 配卡中），有兩區以上時標題列有快速跳轉

// 大廳：卡盒列表由伺服器預先渲染並快取（page.tsx），打開就看得到
// 登入狀態、我訂了幾張，以及依「現在時間」判斷的狀態與日期，等瀏覽器載入後才顯示，
// 避免伺服器與瀏覽器渲染結果不同
// 尚未開放的卡盒不列出（群友看到按不了會以為壞了）：載入前依快取當下判斷，載入後依現在時間，
// 開放時間一到自動出現（不用重新整理）

// 我在各卡盒已訂購的張數（未登入回傳空物件），用來在卡盒卡片上顯示
async function loadMyOrderCounts(): Promise<Record<string, number>> {
    try {
        const res = await fetch('/api/my/orders')
        const data = await res.json()
        if (!data.success) return {}
        return Object.fromEntries(data.orders.map((o: any) => [o.box.code, o.orderedQty]))
    } catch (e) {
        console.error(e)
        return {}
    }
}

export default function Lobby({ boxes }: { boxes: LobbyBox[] }) {
    const [ready, setReady] = useState(false)
    const [me, setMe] = useState<Me | null>(null)
    const [loginError, setLoginError] = useState<string | null>(null)
    const [myCounts, setMyCounts] = useState<Record<string, number>>({})
    // 判斷階段用的現在時間；瀏覽器載入後才有，開放 / 截單時間到時更新
    const [now, setNow] = useState<Date | null>(null)

    useEffect(() => {
        loadMe().then(async (user) => {
            setMe(user)
            if (user) setMyCounts(await loadMyOrderCounts())
            // LINE 登入失敗時，callback 會帶 ?loginError=原因 導回大廳
            setLoginError(new URLSearchParams(window.location.search).get('loginError'))
            setNow(new Date())
            setReady(true)
        })
    }, [])

    // 開放 / 截單時間到時更新現在時間：尚未開放的卡盒自動出現、截單的卡盒自動換到加購區；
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

    return (
        <main className="min-h-screen bg-gray-50 pb-12 text-gray-800">
            <header ref={headerRef} className="bg-emerald-600 text-white p-4 shadow-md sticky top-0 z-10 typing-static">
                <div>
                    <h1 className="text-lg font-bold scroll-line">🃏 遊戲王群組團購大廳</h1>
                    <p className="text-xs text-emerald-100 scroll-line">選擇卡盒進行預購・截單後可加購</p>
                </div>
                {/* 標題與按鈕分兩行，避免手機上擠在一起 */}
                <div className="flex flex-wrap gap-2 mt-3">
                    <Link href="/help" className="text-xs bg-emerald-700 px-3 py-1.5 rounded font-medium hover:bg-emerald-800">
                        ❓ 說明
                    </Link>
                    {me && (
                        <Link href="/orders" className="text-xs bg-emerald-700 px-3 py-1.5 rounded font-medium hover:bg-emerald-800">
                            🛒 我的訂單
                        </Link>
                    )}
                    {isStaff(me) && (
                        <Link href="/admin" className="text-xs bg-emerald-700 px-3 py-1.5 rounded font-medium hover:bg-emerald-800">
                            後台 ⚙️
                        </Link>
                    )}
                </div>
                {sections.length > 1 && (
                    <nav className="flex gap-2 mt-3 overflow-x-auto" aria-label="跳到分區">
                        {sections.map((s) => (
                            <button
                                key={s.key}
                                type="button"
                                onClick={() => jumpTo(s.key)}
                                className="shrink-0 flex items-center gap-1.5 text-xs bg-white text-gray-700 px-3 py-1.5 rounded-full font-medium hover:bg-emerald-50"
                            >
                                <span className={`w-2 h-2 rounded-full ${s.dot}`} />
                                {s.short} {s.boxes.length}
                            </button>
                        ))}
                    </nav>
                )}
            </header>

            <div className="max-w-md mx-auto p-4 space-y-4">
                {loginError && (
                    <div className="bg-red-50 border border-red-200 text-red-700 text-sm p-3 rounded-lg">{loginError}</div>
                )}
                {ready && <MemberNotice me={me} />}
                {visibleBoxes.length === 0 ? (
                    <div className="bg-white p-6 rounded-xl shadow-sm text-center space-y-4">
                        <p className="text-sm text-gray-600">目前尚無開放中的卡盒資料。</p>
                        {/* 管理員：直接去新增卡盒（新卡盒是準備中，公開且到了開放時間才會出現在大廳） */}
                        {isAdmin(me) && (
                            <Link
                                href="/admin/boxes/new"
                                className="inline-block bg-slate-800 text-white px-4 py-2 rounded-lg font-medium text-sm hover:bg-slate-900"
                            >
                                ＋ 新增卡盒
                            </Link>
                        )}
                    </div>
                ) : (
                    sections.map((section) => (
                        <section key={section.key} id={`section-${section.key}`} className="space-y-3">
                            <h2 className="flex items-center gap-2 text-sm font-bold text-gray-600 pt-2">
                                <span className={`w-2.5 h-2.5 rounded-full ${section.dot}`} />
                                {section.title}
                                <span className="text-xs font-normal text-gray-400">{section.boxes.length}</span>
                            </h2>
                            {section.boxes.map((box) => {
                                const isLeftover = section.key === 'LEFTOVER'
                                const isPaused = section.key === 'PAUSED'
                                // 截單後加購與剩卡加購，卡片改用土黃色
                                const isAddon = section.key === 'ADDON' || isLeftover
                                return (
                                    <div
                                        key={box.id}
                                        className={`p-5 rounded-xl shadow-sm border space-y-3 ${
                                            isAddon ? 'bg-yellow-50 border-yellow-300' : 'bg-white border-gray-100'
                                        }`}
                                    >
                                        <div>
                                            <div className="text-xs text-gray-500 min-h-4">
                                                {isLeftover
                                                    ? '已配卡，剩卡開放加購'
                                                    : isAddon
                                                      ? '已截單，開放加購'
                                                      : isPaused
                                                        ? '已截單，等待配卡公布'
                                                        : // 日期依瀏覽器時區顯示，載入後才算
                                                          ready && (
                                                              <>
                                                                  截單：{new Date(box.closeAt).toLocaleString()}
                                                                  {now && closingSoonText(box, now) && (
                                                                      <strong className="ml-2 text-red-600">⏰ {closingSoonText(box, now)}</strong>
                                                                  )}
                                                              </>
                                                          )}
                                            </div>
                                            <h3 className="text-lg font-bold mt-1">{box.name}</h3>
                                            <p className="text-xs text-gray-400 mt-0.5">盒號代碼: {box.code}</p>
                                        </div>
                                        {myCounts[box.code] > 0 && (
                                            <Link
                                                href={`/orders/${encodeURIComponent(box.code)}`}
                                                className="flex items-center justify-between bg-blue-50 border border-blue-200 text-blue-800 text-sm px-3 py-2 rounded-lg"
                                            >
                                                <span>🛒 我已訂購 <strong>{myCounts[box.code]}</strong> 張</span>
                                                {/* 預購、截單後加購還能自己取消或加訂；配卡後只能查看（退卡另外申請） */}
                                                <span className="text-xs font-bold">
                                                    {section.key === 'OPEN' || section.key === 'ADDON' ? '查看 / 修改 →' : '查看 →'}
                                                </span>
                                            </Link>
                                        )}
                                        <Link
                                            href={`/box/${encodeURIComponent(box.code)}`}
                                            className={`block text-center text-white py-2 rounded-lg font-bold text-sm shadow-sm ${
                                                isAddon
                                                    ? 'bg-yellow-600 hover:bg-yellow-700'
                                                    : isPaused
                                                      ? 'bg-gray-500 hover:bg-gray-600'
                                                      : 'bg-emerald-600 hover:bg-emerald-700'
                                            }`}
                                        >
                                            {isLeftover
                                                ? '進入剩卡加購 ➔'
                                                : isAddon
                                                  ? '進入加購頁面 ➔'
                                                  : isPaused
                                                    ? '進入卡盒 ➔'
                                                    : '進入預購頁面 ➔'}
                                        </Link>
                                    </div>
                                )
                            })}
                        </section>
                    ))
                )}
            </div>

            <footer className="text-center text-xs text-gray-400 space-x-3">
                <Link href="/privacy" className="hover:underline">隱私權政策</Link>
                <Link href="/terms" className="hover:underline">使用條款</Link>
            </footer>
        </main>
    )
}