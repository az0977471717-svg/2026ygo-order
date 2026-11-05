'use client'

import { useState, useEffect } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { getBoxPhase, getBoxStatusBadge } from '@/lib/box-status'
import { loadMe, type Me } from '@/lib/me'
import type { LobbyBox } from '@/lib/catalog'
import MemberNotice from './member-notice'

// 大廳：卡盒列表由伺服器預先渲染並快取（page.tsx），打開就看得到
// 登入狀態、我訂了幾張，以及依「現在時間」判斷的狀態與日期，等瀏覽器載入後才顯示，
// 避免伺服器與瀏覽器渲染結果不同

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
    const router = useRouter()
    const [ready, setReady] = useState(false)
    const [seeding, setSeeding] = useState(false)
    const [me, setMe] = useState<Me | null>(null)
    const [loginError, setLoginError] = useState<string | null>(null)
    const [myCounts, setMyCounts] = useState<Record<string, number>>({})

    useEffect(() => {
        loadMe().then(async (user) => {
            setMe(user)
            if (user) setMyCounts(await loadMyOrderCounts())
            // LINE 登入失敗時，callback 會帶 ?loginError=原因 導回大廳
            setLoginError(new URLSearchParams(window.location.search).get('loginError'))
            setReady(true)
        })
    }, [])

    const handleSeed = async () => {
        setSeeding(true)
        try {
            const res = await fetch('/api/seed', { method: 'POST' })
            const data = await res.json()
            if (!data.success) {
                alert('初始化失敗: ' + data.error)
                return
            }
            // 初始化會立即清除卡盒列表快取，重新取得伺服器渲染的列表
            router.refresh()
        } catch (e) {
            console.error(e)
            alert('初始化失敗，請確認伺服器狀態')
        } finally {
            setSeeding(false)
        }
    }

    return (
        <main className="min-h-screen bg-gray-50 pb-12 text-gray-800">
            <header className="bg-emerald-600 text-white p-4 shadow-md sticky top-0 z-10">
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
                    {me?.role === 'ADMIN' && (
                        <Link href="/admin" className="text-xs bg-emerald-700 px-3 py-1.5 rounded font-medium hover:bg-emerald-800">
                            後台 ⚙️
                        </Link>
                    )}
                </div>
            </header>

            <div className="max-w-md mx-auto p-4 space-y-4">
                {loginError && (
                    <div className="bg-red-50 border border-red-200 text-red-700 text-sm p-3 rounded-lg">{loginError}</div>
                )}
                {ready && <MemberNotice me={me} />}
                {boxes.length === 0 ? (
                    <div className="bg-white p-6 rounded-xl shadow-sm text-center space-y-4">
                        <p className="text-sm text-gray-600">目前尚無開放中的卡盒資料。</p>
                        {me?.role === 'ADMIN' && (
                        <button
                            onClick={handleSeed}
                            disabled={seeding}
                            className="inline-block bg-emerald-600 text-white px-4 py-2 rounded-lg font-medium text-sm hover:bg-emerald-700 disabled:opacity-50"
                        >
                            {seeding ? '初始化中...' : '🚀 點此一鍵初始化測試卡盒'}
                        </button>
                        )}
                    </div>
                ) : (
                    boxes.map((box) => {
                        // 狀態依現在時間判斷，等瀏覽器載入後才算
                        const badge = ready ? getBoxStatusBadge(box) : null
                        // 加購期間（截單後到配卡公布前）與剩卡加購（配卡公布後），卡片改用土黃色
                        const phase = ready ? getBoxPhase(box) : null
                        const isLeftover = phase === 'LEFTOVER'
                        const isAddon = phase === 'ADDON' || isLeftover
                        return (
                        <div
                            key={box.id}
                            className={`p-5 rounded-xl shadow-sm border space-y-3 ${
                                isAddon ? 'bg-yellow-50 border-yellow-300' : 'bg-white border-gray-100'
                            }`}
                        >
                            <div className="flex justify-between items-center">
                                {badge ? (
                                    <span className={`${badge.className} text-xs font-semibold px-2.5 py-0.5 rounded`}>
                                        {badge.label}
                                    </span>
                                ) : (
                                    <span className="text-xs text-gray-300">…</span>
                                )}
                                <span className="text-xs text-gray-500">
                                    {!ready
                                        ? ''
                                        : isLeftover
                                          ? box.leftoverClosedAt
                                              ? '已配卡，剩卡已停止加購'
                                              : '已配卡，剩卡開放加購'
                                          : isAddon
                                            ? '已截單，開放加購'
                                            : `截單：${new Date(box.closeAt).toLocaleString()}`}
                                </span>
                            </div>
                            <div>
                                <h2 className="text-lg font-bold">{box.name}</h2>
                                <p className="text-xs text-gray-400 mt-0.5">盒號代碼: {box.code}</p>
                            </div>
                            {myCounts[box.code] > 0 && (
                                <Link
                                    href={`/orders/${encodeURIComponent(box.code)}`}
                                    className="flex items-center justify-between bg-blue-50 border border-blue-200 text-blue-800 text-sm px-3 py-2 rounded-lg"
                                >
                                    <span>🛒 我已訂購 <strong>{myCounts[box.code]}</strong> 張</span>
                                    <span className="text-xs font-bold">查看 / 修改 →</span>
                                </Link>
                            )}
                            <Link
                                href={`/box/${encodeURIComponent(box.code)}`}
                                className={`block text-center text-white py-2 rounded-lg font-bold text-sm shadow-sm ${
                                    isAddon ? 'bg-yellow-600 hover:bg-yellow-700' : 'bg-emerald-600 hover:bg-emerald-700'
                                }`}
                            >
                                {!ready
                                    ? '進入卡盒 ➔'
                                    : isLeftover
                                      ? box.leftoverClosedAt
                                          ? '進入卡盒 ➔'
                                          : '進入剩卡加購 ➔'
                                      : isAddon
                                        ? '進入加購頁面 ➔'
                                        : '進入預購頁面 ➔'}
                            </Link>
                        </div>
                        )
                    })
                )}
            </div>

            <footer className="text-center text-xs text-gray-400 space-x-3">
                <Link href="/privacy" className="hover:underline">隱私權政策</Link>
                <Link href="/terms" className="hover:underline">使用條款</Link>
            </footer>
        </main>
    )
}