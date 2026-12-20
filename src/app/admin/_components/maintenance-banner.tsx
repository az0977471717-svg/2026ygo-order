'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { loadMaintenance } from '@/lib/core/maintenance-status'
import { useIsAdmin } from './use-role'
import { MAINTENANCE_BANNER_POLL_MS, pollWhileVisible } from '@/lib/core/timing'

// 後台每一頁頁首下方的「維護中」提醒，避免做完事忘了關閉維護模式
// 開關在系統分頁（/admin/system 的 MaintenanceToggle）；切換後送出 maintenance-changed 事件，這裡立即更新
export const MAINTENANCE_CHANGED_EVENT = 'maintenance-changed'


export default function MaintenanceBanner() {
    const admin = useIsAdmin() === true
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
        // 只在前景定時更新，切回來立刻更新；間隔在 lib/core/timing 調
        const stop = pollWhileVisible(refresh, MAINTENANCE_BANNER_POLL_MS)
        window.addEventListener(MAINTENANCE_CHANGED_EVENT, refresh)
        return () => {
            stopped = true
            stop()
            window.removeEventListener(MAINTENANCE_CHANGED_EVENT, refresh)
        }
    }, [])

    if (!on) return null
    return (
        <div role="status" className="bg-amber-400 text-amber-950 text-xs font-bold px-4 py-2 flex items-center justify-between gap-2">
            <span>
                🛠️ 系統維護中，目前僅管理員可使用{message ? `（${message}）` : ''}。{admin && '完成後請記得關閉。'}
            </span>
            {/* 連到系統分頁的維護開關（僅管理員看得到） */}
            {admin && (
                <Link href="/admin/system" className="shrink-0 underline underline-offset-2 hover:text-amber-800">
                    前往關閉 →
                </Link>
            )}
        </div>
    )
}
