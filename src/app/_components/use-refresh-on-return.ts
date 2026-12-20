'use client'

import { useEffect, useRef } from 'react'
import { RETURN_REFRESH_MS, shouldRefreshOnReturn } from '@/lib/core/timing'

// 群友頁：切到背景超過 RETURN_REFRESH_MS（lib/core/timing）再切回來時呼叫 refresh 重抓即時資料
// 例如在 LINE 看到「已公布配卡」切回瀏覽器，不用自己重新整理；背景期間不打 API
export function useRefreshOnReturn(refresh: () => void) {
    const refreshRef = useRef(refresh)
    useEffect(() => {
        refreshRef.current = refresh
    }, [refresh])
    useEffect(() => {
        let hiddenAt: number | null = null
        const onChange = () => {
            if (document.visibilityState === 'hidden') {
                hiddenAt = Date.now()
                return
            }
            if (shouldRefreshOnReturn(hiddenAt, Date.now(), RETURN_REFRESH_MS)) refreshRef.current()
            hiddenAt = null
        }
        document.addEventListener('visibilitychange', onChange)
        return () => document.removeEventListener('visibilitychange', onChange)
    }, [])
}
