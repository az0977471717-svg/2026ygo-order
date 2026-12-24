'use client'

import { useEffect, useState } from 'react'

// 登入後要回到的站內路徑（首頁、維護畫面、測試登入頁不用帶）
function loginHref() {
    const path = `${window.location.pathname}${window.location.search}`
    return path && path !== '/' && !path.startsWith('/maintenance') && !path.startsWith('/test-login')
        ? `/api/auth/login?next=${encodeURIComponent(path)}`
        : '/api/auth/login'
}

// 登入按鈕：一律連到 /api/auth/login（伺服器決定導向哪裡），並帶上目前站內路徑讓登入後自動導回原頁
export default function LoginButton({ className }: { className?: string }) {
    const [label, setLabel] = useState('登入')
    const [href, setHref] = useState('/api/auth/login')

    useEffect(() => {
        let ignore = false
        const nextHref = loginHref()
        fetch('/api/auth/mode')
            .then((res) => res.json())
            .then((data) => {
                if (ignore) return
                setHref(nextHref)
                setLabel(data.testLogin ? '測試登入' : '用 LINE 登入')
            })
            .catch(() => {
                if (ignore) return
                setHref(nextHref)
                setLabel('登入')
            })
        return () => {
            ignore = true
        }
    }, [])

    return (
        // 點下去時才算一次網址：/api/auth/mode 還沒回來就點，也會帶上 ?next= 回到原頁
        <a href={href} onClick={(e) => (e.currentTarget.href = loginHref())} className={className}>
            {label}
        </a>
    )
}
