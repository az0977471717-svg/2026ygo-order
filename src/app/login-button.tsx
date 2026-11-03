'use client'

import { useEffect, useState } from 'react'

// 登入按鈕：一律連到 /api/auth/login（伺服器決定導向哪裡），文字依測試模式顯示「測試登入」或「LINE 登入」
export default function LoginButton({ className }: { className?: string }) {
    const [label, setLabel] = useState('登入')

    useEffect(() => {
        fetch('/api/auth/mode')
            .then((res) => res.json())
            .then((data) => setLabel(data.testLogin ? '測試登入' : 'LINE 登入'))
            .catch(() => setLabel('登入'))
    }, [])

    return (
        <a href="/api/auth/login" className={className}>
            {label}
        </a>
    )
}
