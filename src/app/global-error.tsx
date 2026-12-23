'use client' // 錯誤畫面必須是 Client Component

import { useEffect } from 'react'
import Link from 'next/link'
import * as Sentry from '@sentry/nextjs'
import './globals.css'
import ErrorScreen, { primaryButton, secondaryButton } from './_components/error-screen'

// 最外層（根 layout）也壞掉時的中文畫面：會取代整個根 layout，所以要自己帶 <html>、<body> 與樣式
// 群友端配色的 script 不會執行，用預設顏色；不能匯出 metadata，標題用 <title>
export default function GlobalError({ error, retry }: { error: unknown; retry: () => void }) {
    useEffect(() => {
        console.error(error)
        Sentry.captureException(error)
    }, [error])
    const digest = error instanceof Error && 'digest' in error ? String(error.digest) : null

    return (
        <html lang="zh-Hant">
            <body className="min-h-full flex flex-col antialiased">
                <title>系統發生錯誤</title>
                <ErrorScreen
                    icon="⚠️"
                    title="系統發生錯誤"
                    actions={
                        <>
                            <button type="button" onClick={() => retry()} className={primaryButton}>
                                重新載入
                            </button>
                            <Link href="/" className={secondaryButton}>
                                回大廳
                            </Link>
                        </>
                    }
                >
                    <p>可能是網路不穩或系統暫時忙碌，請稍等幾秒再試一次。</p>
                    <p>如果一直發生，請截圖給店長。</p>
                    {digest && <p className="text-[11px] text-gray-400">錯誤代碼：{digest}</p>}
                </ErrorScreen>
            </body>
        </html>
    )
}
