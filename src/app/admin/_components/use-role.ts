'use client'

import { useEffect, useState } from 'react'
import { loadMe, type Me } from '@/lib/core/me'
import { isAdmin } from '@/lib/core/roles'

// 後台子頁面判斷目前登入者是不是管理員（助手看不到只有管理員能做的按鈕；API 也會再擋一次）
// 多個元件共用同一次 /api/me 的結果，但只記一分鐘：角色被改、換帳號登入後不用重新整理也會更新
// 查詢失敗（網路不穩、登入過期）不記住，下次換頁再查，避免一次失敗整段時間都被當成不是管理員
const CACHE_MS = 60_000
let cached: { promise: Promise<Me | null>; at: number } | null = null
function loadMeCached(): Promise<Me | null> {
    if (cached && Date.now() - cached.at < CACHE_MS) return cached.promise
    const promise = loadMe().then((me) => {
        if (me === null && cached?.promise === promise) cached = null
        return me
    })
    cached = { promise, at: Date.now() }
    return promise
}

// 載入前回傳 null：呼叫端先不顯示管理員專用按鈕，避免助手看到按鈕閃一下
export function useIsAdmin(): boolean | null {
    const [admin, setAdmin] = useState<boolean | null>(null)
    useEffect(() => {
        let ignore = false
        loadMeCached().then((me) => {
            if (!ignore) setAdmin(isAdmin(me))
        })
        return () => {
            ignore = true
        }
    }, [])
    return admin
}
