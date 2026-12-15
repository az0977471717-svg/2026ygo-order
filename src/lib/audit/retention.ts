// 操作紀錄的保留期限與定期清除規則（清除本身見 app/api/cron/audit-cleanup）
// - 超過保留期限（預設 365 天，環境變數 AUDIT_RETENTION_DAYS 可調，最少 30 天）的紀錄每天自動刪除
// - KEEP_ACTIONS 不刪：程式的計算會讀這些紀錄（剩卡張數、遞補排除退過卡的人、改價說明、
//   調低開出張數的通知、公開前的露天導出提醒），封存的卡盒也可能重新開團，刪了會算錯；
//   下單（ORDER_PLACE）也不刪：誰、什麼時候下了什麼單，日後有爭議時要查得到
// - 到期前 EXPIRING_NOTICE_DAYS 天開始在後台提醒，需要的話先下載 CSV
// 此檔不可 import prisma

const DAY = 24 * 60 * 60 * 1000

export const DEFAULT_RETENTION_DAYS = 365
export const MIN_RETENTION_DAYS = 30
export const EXPIRING_NOTICE_DAYS = 30

export const KEEP_ACTIONS = [
    'ALLOCATION_PUBLISH',
    'ORDER_PLACE',
    'LEFTOVER_PURCHASE',
    'TICKET_RETURN_APPROVE',
    'TICKET_RETURN_BY_ADMIN',
    'SKU_REPRICE_LOCKED',
    'PULLED_QTY_DECREASE',
    'RUTEN_EXPORT',
    // role-history.ts 靠 USER_UPDATE 回推永久紀錄上的「操作當時角色」與曾任管理員／助手標示，不可清除
    'USER_UPDATE',
]

// 環境變數的保留天數；沒設、格式不對用預設值，太短的拉到最少天數（避免設錯把紀錄幾乎清光）
export function retentionDays(raw: string | undefined = process.env.AUDIT_RETENTION_DAYS): number {
    const n = Number(raw)
    if (!raw || !Number.isInteger(n) || n <= 0) return DEFAULT_RETENTION_DAYS
    return Math.max(MIN_RETENTION_DAYS, n)
}

// 這個時間以前的紀錄會被清除
export const cleanupCutoff = (now: Date, days: number) => new Date(now.getTime() - days * DAY)

// 即將清除的範圍：清除線到清除線之後 EXPIRING_NOTICE_DAYS 天（這段期間的紀錄一個月內會被刪）
export function expiringRange(now: Date, days: number) {
    const from = cleanupCutoff(now, days)
    return { from, to: new Date(from.getTime() + EXPIRING_NOTICE_DAYS * DAY) }
}
