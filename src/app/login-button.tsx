'use client'

import { useEffect, useState } from 'react'

// 登入按鈕：一律連到 /api/auth/login（伺服器決定導向哪裡），並帶上目前站內路徑讓登入後自動導回原頁
export default function LoginButton({ className }: { className?: string }) {
    const [label, setLabel] = useState('登入')
    const [href, setHref] = useState('/api/auth/login')

    useEffect(() => {
        let ignore = false
        const path = `${window.location.pathname}${window.location.search}`
        const nextHref =
            path && path !== '/' && !path.startsWith('/maintenance') && !path.startsWith('/test-login')
                ? `/api/auth/login?next=${encodeURIComponent(path)}`
                : '/api/auth/login'
        fetch('/api/auth/mode')
            .then((res) => res.json())
            .then((data) => {
                if (ignore) return
                setHref(nextHref)
                setLabel(data.testLogin ? '測試登入' : 'LINE 登入')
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
        <a href={href} className={className}>
            {label}
        </a>
    )
}
