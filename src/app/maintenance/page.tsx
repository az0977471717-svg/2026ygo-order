'use client'

import { useEffect, useState } from 'react'
import { MAINTENANCE_SCREEN_ID, loadMaintenance, type MaintenanceStatus } from '@/lib/core/maintenance-status'
import LoginButton from '@/app/login-button'

// 系統維護畫面：維護期間 src/proxy.ts 把一般會員的每一頁換成這頁（網址不變）
// 維護結束後，根 layout 的 MaintenanceWatcher 會自動重新整理回到原本的頁面
// 直接打開這頁、但目前沒有維護（或自己是管理員）時，顯示連回大廳的連結

export default function MaintenancePage() {
    // 一開始就顯示維護畫面（不等狀態載入，避免閃一下「載入中」）；載入後再補上說明與開始時間
    const [status, setStatus] = useState<MaintenanceStatus | null>(null)
    // LINE 登入失敗會導回 /?loginError=...，維護期間那頁換成這頁，所以在這裡也要顯示（讀完清掉網址參數）
    const [loginError, setLoginError] = useState<string | null>(null)

    useEffect(() => {
        loadMaintenance().then(setStatus)
        const url = new URL(window.location.href)
        const err = url.searchParams.get('loginError')
        if (!err) return
        url.searchParams.delete('loginError')
        window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash)
        let ignore = false
        Promise.resolve().then(() => {
            if (!ignore) setLoginError(err)
        })
        return () => {
            ignore = true
        }
    }, [])

    if (status && (!status.maintenance || status.canBypass)) {
        return (
            <main className="min-h-screen flex items-center justify-center bg-gray-100 p-6 text-gray-700">
                <div className="text-center space-y-3">
                    <p>{status.maintenance ? '系統維護中，店長可以正常使用。' : '系統目前沒有在維護。'}</p>
                    {/* 整頁載入回大廳（刻意不用 Link） */}
                    {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
                    <a href="/" className="underline text-emerald-600">
                        回到大廳
                    </a>
                </div>
            </main>
        )
    }

    return (
        <main id={MAINTENANCE_SCREEN_ID} className="min-h-screen flex items-center justify-center bg-gray-100 p-6 text-gray-800">
            <div className="max-w-sm w-full bg-white rounded-2xl shadow-sm border border-slate-200 p-6 text-center space-y-4">
                <div className="text-4xl" aria-hidden>
                    🛠️
                </div>
                <h1 className="text-lg font-bold">系統維護中</h1>
                {status?.message && <p className="text-sm text-gray-700 whitespace-pre-wrap break-words">{status.message}</p>}
                <p className="text-xs text-gray-500">
                    維護期間暫停預購、結帳與退卡。維護結束後這個頁面會自動重新整理，登入狀態會保留，不用重新登入。
                </p>
                {status?.since && <p className="text-[11px] text-gray-400">開始於 {new Date(status.since).toLocaleString()}</p>}
                <div className="pt-2 border-t text-[11px] text-gray-400 space-y-2">
                    <p>店長請登入後繼續使用</p>
                    {loginError && <p className="text-xs text-red-600">{loginError}</p>}
                    <LoginButton className="inline-block bg-slate-200 text-gray-800 px-3 py-1.5 rounded-lg font-bold" />
                </div>
            </div>
        </main>
    )
}
