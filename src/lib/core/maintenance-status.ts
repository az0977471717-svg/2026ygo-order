// 前端取得系統維護狀態（呼叫 /api/maintenance，proxy 不擋這支）
// 維護畫面、已開著的頁面定期檢查、後台「維護中」橫幅與開關共用

export type MaintenanceStatus = {
    maintenance: boolean
    message: string | null
    since: string | null
    canBypass: boolean // 目前登入者在維護期間能不能使用（已核准的管理員）
}

// 維護說明的字數上限（前後端共用）
export const MAX_MAINTENANCE_MESSAGE = 200

// 維護畫面的根元素 id：定期檢查時用來判斷目前是不是停在維護畫面
export const MAINTENANCE_SCREEN_ID = 'maintenance-screen'

export async function loadMaintenance(): Promise<MaintenanceStatus | null> {
    try {
        const res = await fetch('/api/maintenance', { cache: 'no-store' })
        const data = await res.json()
        return data.success
            ? { maintenance: data.maintenance, message: data.message, since: data.since, canBypass: data.canBypass }
            : null
    } catch {
        return null
    }
}
