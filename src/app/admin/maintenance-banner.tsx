'use client'

import { useEffect, useState } from 'react'
import { loadMaintenance } from '@/lib/maintenance-status'

// 後台每一頁頁首下方的「維護中」提醒，避免做完事忘了關閉維護模式
// 開關在後台首頁（MaintenanceToggle）；切換後送出 maintenance-changed 事件，這裡立即更新
export const MAINTENANCE_CHANGED_EVENT = 'maintenance-changed'

const INTERVAL_MS = 30_000

export default function MaintenanceBanner() {
    const [message, setMessage] = useState<string | null>(null)
    const [on, setOn] = useState(false)

    useEffect(() => {
        let stopped = false
        const refresh = async () => {
            const s = await loadMaintenance()
            if (stopped || !s) return
            setOn(s.maintenance)
            setMessage(s.message)
        }
        refresh()
        const timer = window.setInterval(refresh, INTERVAL_MS)
        window.addEventListener(MAINTENANCE_CHANGED_EVENT, refresh)
        return () => {
            stopped = true
            window.clearInterval(timer)
            window.removeEventListener(MAINTENANCE_CHANGED_EVENT, refresh)
        }
    }, [])

    if (!on) return null
    return (
        <div role="status" className="bg-amber-400 text-amber-950 text-xs font-bold px-4 py-2">
            🛠️ 系統維護中，玩家目前無法使用{message ? `（${message}）` : ''}。完成後請到後台首頁關閉。
        </div>
    )
}
