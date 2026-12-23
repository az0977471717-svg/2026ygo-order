'use client' // 錯誤畫面必須是 Client Component

import { useEffect } from 'react'
import Link from 'next/link'
import * as Sentry from '@sentry/nextjs'
import ErrorScreen, { primaryButton, secondaryButton } from './_components/error-screen'

// 頁面發生錯誤（例如暫時連不上資料庫）時的中文畫面；錯誤原文不顯示給群友，只印在瀏覽器 console
// 正式環境伺服器端的錯誤只帶 digest（代碼），可以對照 Vercel log
export default function ErrorPage({ error, retry }: { error: unknown; retry: () => void }) {
    useEffect(() => {
        console.error(error)
        Sentry.captureException(error)
    }, [error])
    const digest = error instanceof Error && 'digest' in error ? String(error.digest) : null

    return (
        <ErrorScreen
            icon="⚠️"
            title="頁面載入失敗"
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
    )
}
