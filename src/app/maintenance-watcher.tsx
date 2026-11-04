'use client'

import { useEffect } from 'react'
import { MAINTENANCE_SCREEN_ID, loadMaintenance } from '@/lib/maintenance-status'

// 每一頁都會掛的維護狀態檢查（放在根 layout，不顯示任何東西）
// - 每 30 秒、以及切回這個分頁時檢查一次
// - 進入維護、且自己不能使用（不是管理員）→ 重新整理，proxy 會換成維護畫面
// - 停在維護畫面、維護已結束 → 重新整理，回到原本的頁面
// 登入狀態不受影響，重新整理後就能繼續使用

const INTERVAL_MS = 30_000

export default function MaintenanceWatcher() {
    useEffect(() => {
        let stopped = false
        const check = async () => {
            const status = await loadMaintenance()
            if (stopped || !status) return
            const onScreen = !!document.getElementById(MAINTENANCE_SCREEN_ID)
            const blocked = status.maintenance && !status.canBypass
            if (blocked !== onScreen) window.location.reload()
        }
        const onVisible = () => {
            if (document.visibilityState === 'visible') check()
        }
        const timer = window.setInterval(check, INTERVAL_MS)
        document.addEventListener('visibilitychange', onVisible)
        return () => {
            stopped = true
            window.clearInterval(timer)
            document.removeEventListener('visibilitychange', onVisible)
        }
    }, [])
    return null
}
