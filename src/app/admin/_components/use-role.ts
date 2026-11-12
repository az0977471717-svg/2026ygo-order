'use client'

import { useEffect, useState } from 'react'
import { loadMe, type Me } from '@/lib/core/me'
import { isAdmin } from '@/lib/core/roles'

// 後台子頁面判斷目前登入者是不是管理員（助手看不到只有管理員能做的按鈕；API 也會再擋一次）
// 同一次瀏覽只查一次 /api/me，多個元件共用
let mePromise: Promise<Me | null> | null = null
const loadMeOnce = () => (mePromise ??= loadMe())

// 載入前回傳 null：呼叫端先不顯示管理員專用按鈕，避免助手看到按鈕閃一下
export function useIsAdmin(): boolean | null {
    const [admin, setAdmin] = useState<boolean | null>(null)
    useEffect(() => {
        let ignore = false
        loadMeOnce().then((me) => {
            if (!ignore) setAdmin(isAdmin(me))
        })
        return () => {
            ignore = true
        }
    }, [])
    return admin
}
