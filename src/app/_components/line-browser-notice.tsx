'use client'

import { useEffect, useState } from 'react'
import { EXTERNAL_PARAM, isLineInApp, stripExternalParam } from '@/lib/core/line-browser'

// LINE 內建瀏覽器的後備提示（自動導向見 lib/core/line-browser 與 root layout）：
// - 帶著 openExternalBrowser=1 還在 LINE 裡 = LINE 沒接手，請群友自己點「用預設瀏覽器開啟」；按「知道了」這次不再顯示
// - 已經到了手機瀏覽器：把參數從網址拿掉，不顯示任何東西

const DISMISS_KEY = 'line-notice-dismissed'

export default function LineBrowserNotice() {
    const [show, setShow] = useState(false)

    useEffect(() => {
        const ua = navigator.userAgent
        const stripped = stripExternalParam(window.location.href, ua)
        if (stripped) window.history.replaceState(window.history.state, '', stripped)
        let dismissed = false
        try {
            dismissed = sessionStorage.getItem(DISMISS_KEY) === '1'
        } catch {}
        const stuck = isLineInApp(ua) && new URL(window.location.href).searchParams.get(EXTERNAL_PARAM) === '1'
        // 瀏覽器載入後才知道是不是在 LINE 裡，只能在這裡決定
        // eslint-disable-next-line react-hooks/set-state-in-effect
        if (stuck && !dismissed) setShow(true)
    }, [])

    if (!show) return null
    const dismiss = () => {
        try {
            sessionStorage.setItem(DISMISS_KEY, '1')
        } catch {}
        setShow(false)
    }
    return (
        <div role="status" className="sticky top-0 z-30 bg-amber-50 border-b border-amber-300 text-amber-900 text-sm px-4 py-2.5">
            <div className="max-w-md mx-auto flex items-start gap-3">
                <p className="flex-1">
                    在 LINE 裡切去回訊息，畫面會被關掉、選到一半的卡會不見。建議點右下角<strong>「⋯」→「用預設瀏覽器開啟」</strong>（第一次要按一下允許登入）。
                </p>
                <button onClick={dismiss} className="shrink-0 text-xs font-bold underline py-1">
                    知道了
                </button>
            </div>
        </div>
    )
}
