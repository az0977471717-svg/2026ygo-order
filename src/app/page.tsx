'use client'

import { useState, useEffect } from 'react'
import Link from 'next/link'
import { getBoxStatusBadge } from '@/lib/box-status'
import { loadMe, type Me } from '@/lib/me'
import MemberNotice from './member-notice'

async function loadBoxes(): Promise<any[]> {
    try {
        const res = await fetch('/api/boxes')
        const data = await res.json()
        return data.success ? data.boxes : []
    } catch (e) {
        console.error(e)
        return []
    }
}

export default function LobbyPage() {
    const [boxes, setBoxes] = useState<any[]>([])
    const [loading, setLoading] = useState(true)
    const [seeding, setSeeding] = useState(false)
    const [me, setMe] = useState<Me | null>(null)
    const [loginError, setLoginError] = useState<string | null>(null)

    useEffect(() => {
        Promise.all([loadBoxes(), loadMe()]).then(([list, user]) => {
            setBoxes(list)
            setMe(user)
            // LINE 登入失敗時，callback 會帶 ?loginError=原因 導回大廳
            setLoginError(new URLSearchParams(window.location.search).get('loginError'))
            setLoading(false)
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
            setBoxes(await loadBoxes())
        } catch (e) {
            console.error(e)
            alert('初始化失敗，請確認伺服器狀態')
        } finally {
            setSeeding(false)
        }
    }

    if (loading) return <div className="p-8 text-center text-gray-500">載入卡盒大廳中...</div>

    return (
        <main className="min-h-screen bg-gray-50 pb-12 text-gray-800">
            <header className="bg-emerald-600 text-white p-4 shadow-md sticky top-0 z-10 flex justify-between items-center">
                <div>
                    <h1 className="text-lg font-bold">🃏 遊戲王群組預購大廳</h1>
                    <p className="text-xs text-emerald-100">請選擇下方要參與預購的卡盒</p>
                </div>
                {me?.role === 'ADMIN' && (
                    <Link href="/admin" className="text-xs bg-emerald-700 px-3 py-1.5 rounded font-medium hover:bg-emerald-800">
                        管理者後台 ⚙️
                    </Link>
                )}
            </header>

            <div className="max-w-md mx-auto p-4 space-y-4">
                {loginError && (
                    <div className="bg-red-50 border border-red-200 text-red-700 text-sm p-3 rounded-lg">{loginError}</div>
                )}
                <MemberNotice me={me} />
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
                        const badge = getBoxStatusBadge(box)
                        return (
                        <div key={box.id} className="bg-white p-5 rounded-xl shadow-sm border border-gray-100 space-y-3">
                            <div className="flex justify-between items-center">
                                <span className={`${badge.className} text-xs font-semibold px-2.5 py-0.5 rounded`}>
                                    {badge.label}
                                </span>
                                <span className="text-xs text-gray-500">截單：{new Date(box.closeAt).toLocaleString()}</span>
                            </div>
                            <div>
                                <h2 className="text-lg font-bold">{box.name}</h2>
                                <p className="text-xs text-gray-400 mt-0.5">盒號代碼: {box.code}</p>
                            </div>
                            <a
                                href={`/box/${box.code}`}
                                className="block text-center bg-emerald-600 text-white py-2 rounded-lg font-bold text-sm hover:bg-emerald-700 shadow-sm"
                            >
                                進入預購頁面 ➔
                            </a>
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