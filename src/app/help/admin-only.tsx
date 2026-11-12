'use client'

import { useEffect, useState, type ReactNode } from 'react'
import { loadMe } from '@/lib/core/me'
import { isStaff } from '@/lib/core/roles'

// 只有管理員與助手才顯示內容（說明頁的後台操作流程）
// 說明頁是靜態頁，登入身分要在瀏覽器確認，所以這段在載入後才出現
export default function AdminOnly({ children }: { children: ReactNode }) {
    const [isAdmin, setIsAdmin] = useState(false)

    useEffect(() => {
        let ignore = false
        loadMe().then((me) => {
            if (!ignore) setIsAdmin(isStaff(me))
        })
        return () => {
            ignore = true
        }
    }, [])

    useEffect(() => {
        // 從後台「說明」連到 /help#admin 時，內容載入後再捲到管理員區塊
        if (isAdmin && window.location.hash === '#admin') {
            document.getElementById('admin')?.scrollIntoView()
        }
    }, [isAdmin])

    return isAdmin ? <>{children}</> : null
}
