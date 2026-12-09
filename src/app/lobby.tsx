'use client'

import { useState, useEffect, useRef } from 'react'
import Link from 'next/link'
import { isNotYetOpen } from '@/lib/box/box-status'
import { isAdmin, isStaff } from '@/lib/core/roles'
import { summarizeTodo, type MyOrderRow } from '@/lib/order/my-todo'
import PlayerNav from './_components/player-nav'
import { loadMe, type Me } from '@/lib/core/me'
import type { LobbyBox } from '@/lib/box/catalog'
import MemberNotice from './member-notice'
import { closingSoonText, groupLobbyBoxes, msUntilLobbyRefresh, type LobbySectionKey } from './lobby-sections'

// 卡盒依群友能做什麼分區（預購 / 截單後加購 / 剩卡加購 / 配卡中），有兩區以上時標題列有快速跳轉
// 說明、我的訂單、後台在底部導覽（player-nav）；已核准的會員資料與登出在「我的訂單」

// 大廳：卡盒列表由伺服器預先渲染並快取（page.tsx），打開就看得到
// 登入狀態、我訂了幾張，以及依「現在時間」判斷的狀態與日期，等瀏覽器載入後才顯示，
// 避免伺服器與瀏覽器渲染結果不同
// 尚未開放的卡盒不列出（群友看到按不了會以為壞了）：載入前依快取當下判斷，載入後依現在時間，
// 開放時間一到自動出現（不用重新整理）

// 我的訂單：各卡盒已訂購的張數（卡盒卡片上顯示），與要動手的卡盒數（底部導覽「我的訂單」上的紅色數字）
async function loadMyOrders(): Promise<{ counts: Record<string, number>; actionBoxes: number }> {
    try {
        const res = await fetch('/api/my/orders')
        const data = await res.json()
        if (!data.success) return { counts: {}, actionBoxes: 0 }
        const orders: MyOrderRow[] = data.orders
        return {
            counts: Object.fromEntries(orders.map((o) => [o.box.code, o.orderedQty])),
            actionBoxes: summarizeTodo(orders).actionBoxes,
        }
    } catch (e) {
        console.error(e)
        return { counts: {}, actionBoxes: 0 }
    }
}

// 截單時間（依瀏覽器時區）：12/10 23:59
const fmtClose = (iso: string) =>
    new Date(iso).toLocaleString('zh-TW', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })

export default function Lobby({ boxes }: { boxes: LobbyBox[] }) {
    const [ready, setReady] = useState(false)
    const [me, setMe] = useState<Me | null>(null)
    const [loginError, setLoginError] = useState<string | null>(null)
    const [myCounts, setMyCounts] = useState<Record<string, number>>({})
    const [actionBoxes, setActionBoxes] = useState(0)
    // 判斷階段用的現在時間；瀏覽器載入後才有，開放 / 截單時間到時更新
    const [now, setNow] = useState<Date | null>(null)

    useEffect(() => {
        loadMe().then(async (user) => {
            setMe(user)
            if (user) {
                const mine = await loadMyOrders()
                setMyCounts(mine.counts)
                setActionBoxes(mine.actionBoxes)
            }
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
        <main className="min-h-screen bg-gray-100 pb-24 text-gray-800">
            {/* 頁首只留標題與分區跳轉；說明、我的訂單、後台在底部導覽 */}
            <header ref={headerRef} className="bg-white border-b border-gray-200 px-4 pt-4 pb-3 sticky top-0 z-10 typing-static">
                <div className="max-w-md mx-auto">
                    <h1 className="text-lg font-black scroll-line">遊戲王群組團購大廳</h1>
                    <p className="text-xs text-gray-600 scroll-line">選擇卡盒預購・截單後可加購</p>
                    {sections.length > 1 && (
                        <nav className="flex gap-2 mt-3 overflow-x-auto" aria-label="跳到分區">
                            {sections.map((s) => (
                                <button
                                    key={s.key}
                                    type="button"
                                    onClick={() => jumpTo(s.key)}
                                    className="shrink-0 flex items-center gap-1.5 text-xs bg-gray-100 text-gray-700 px-3 py-1.5 rounded-full font-medium hover:bg-gray-200"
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
                {/* 未登入、待審核、停用才提示；已核准的會員資料在「我的訂單」 */}
                {ready && me?.status !== 'APPROVED' && <MemberNotice me={me} />}
                {visibleBoxes.length === 0 ? (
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
                ) : (
                    sections.map((section) => (
                        <section key={section.key} id={`section-${section.key}`} className="space-y-3">
                            <h2 className="flex items-center gap-2 text-sm font-bold text-gray-700 pt-2 px-1">
                                <span className={`w-2.5 h-2.5 rounded-full ${section.dot}`} />
                                {section.title}
                                <span className="text-xs font-normal text-gray-600">{section.boxes.length}</span>
                            </h2>
                            {section.boxes.map((box) => {
                                const isOpen = section.key === 'OPEN'
                                const isLeftover = section.key === 'LEFTOVER'
                                const isPaused = section.key === 'PAUSED'
                                const soon = isOpen && now ? closingSoonText(box, now) : null
                                // 狀態小標籤：預購中標截單時間（快截單變紅）；日期依瀏覽器時區，載入後才顯示
                                const tag = isOpen
                                    ? {
                                          text: soon ?? (ready ? `${fmtClose(box.closeAt)} 截單` : '預購中'),
                                          className: soon ? 'bg-red-100 text-red-700' : 'bg-emerald-50 text-emerald-700',
                                      }
                                    : isLeftover
                                      ? { text: '已配卡・剩卡加購', className: 'bg-orange-100 text-orange-800' }
                                      : isPaused
                                        ? { text: '已截單・等待配卡公布', className: 'bg-gray-100 text-gray-600' }
                                        : { text: '已截單・開放加購', className: 'bg-amber-100 text-amber-800' }
                                return (
                                    <div key={box.id} className="bg-white p-4 rounded-2xl shadow-sm space-y-3">
                                        <div className="flex items-center justify-between gap-2">
                                            <span className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${tag.className}`}>{tag.text}</span>
                                            <span className="text-[11px] text-gray-600">{box.code}</span>
                                        </div>
                                        <h3 className="text-lg font-bold leading-snug">{box.name}</h3>
                                        {myCounts[box.code] > 0 && (
                                            <Link
                                                href={`/orders/${encodeURIComponent(box.code)}`}
                                                className="flex items-center justify-between bg-gray-50 text-sm px-3 py-2 rounded-lg hover:bg-gray-100"
                                            >
                                                <span>
                                                    我已訂 <strong>{myCounts[box.code]}</strong> 張
                                                </span>
                                                {/* 預購、截單後加購還能自己取消或加訂；配卡後只能查看（退卡另外申請） */}
                                                <span className="text-xs font-bold text-emerald-700">
                                                    {section.key === 'OPEN' || section.key === 'ADDON' ? '查看 / 修改 →' : '查看 →'}
                                                </span>
                                            </Link>
                                        )}
                                        {/* 預購用實心按鈕；加購、剩卡用外框；配卡中灰色 */}
                                        <Link
                                            href={`/box/${encodeURIComponent(box.code)}`}
                                            className={`block text-center py-2.5 rounded-xl font-bold text-sm ${
                                                isOpen
                                                    ? 'bg-emerald-700 text-white hover:bg-emerald-800'
                                                    : isPaused
                                                      ? 'border-2 border-gray-300 text-gray-600 hover:bg-gray-50'
                                                      : 'border-2 border-emerald-700 text-emerald-700 hover:bg-emerald-50'
                                            }`}
                                        >
                                            {isLeftover ? '進入剩卡加購' : isPaused ? '進入卡盒' : isOpen ? '進入預購' : '進入加購'}
                                        </Link>
                                    </div>
                                )
                            })}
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