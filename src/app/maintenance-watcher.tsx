'use client'

import { useEffect } from 'react'
import { MAINTENANCE_SCREEN_ID, loadMaintenance } from '@/lib/core/maintenance-status'
import { MAINTENANCE_POLL_MS, pollWhileVisible } from '@/lib/core/timing'

// 每一頁都會掛的維護狀態檢查（放在根 layout，不顯示任何東西）
// - 畫面在前景時每 MAINTENANCE_POLL_MS（lib/core/timing）、以及切回這個分頁時檢查一次
// - 進入維護、且自己不能使用（不是管理員）→ 重新整理，proxy 會換成維護畫面
// - 停在維護畫面、維護已結束 → 重新整理，回到原本的頁面
// 登入狀態不受影響，重新整理後就能繼續使用
// 分卡分組連結（/pick/*）不受維護模式影響，這裡也略過


export default function MaintenanceWatcher() {
    useEffect(() => {
        let stopped = false
        const check = async () => {
            // 分卡分組連結（/pick/*）與測試登入頁（/test-login）維護期間也能開，不需要強制重整
            const path = window.location.pathname
            if (path.startsWith('/pick/') || path === '/test-login' || path.startsWith('/test-login/')) return
            const status = await loadMaintenance()
            if (stopped || !status) return
            const onScreen = !!document.getElementById(MAINTENANCE_SCREEN_ID)
            const blocked = status.maintenance && !status.canBypass
            if (blocked !== onScreen) window.location.reload()
        }
        // 只在畫面在前景時查（背景分頁、手機鎖屏不打 API），切回來立刻查一次；間隔在 lib/core/timing 調
        const stop = pollWhileVisible(check, MAINTENANCE_POLL_MS)
        return () => {
            stopped = true
            stop()
        }
    }, [])
    return null
}
