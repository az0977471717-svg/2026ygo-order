import 'server-only'

import type { Prisma } from '@/generated/prisma/client'

// 會員刪除 / 清除個資共用（只在伺服器端使用）
// - 沒下過單的會員：整筆刪除
// - 下過單的會員：清除個資（名稱、暱稱、LINE 帳號），保留訂單與帳務紀錄供對帳
// - 批次清除：待審核超過 CLEANUP_PENDING_DAYS 天、且沒下過單的帳號

// 待審核多久沒處理就可以批次清除（約 2 個月）
export const CLEANUP_PENDING_DAYS = 62

// 清除個資後的顯示名稱與 LINE 帳號（LINE 帳號換掉後，本人再登入會建立全新的帳號）
// 名稱加上帳號 id 的前 4 碼（例：已刪除會員 #A3F2）：看不出是誰，但帳務上分得出是不同的人
export const anonymizedName = (userId: string) => `已刪除會員 #${userId.replace(/-/g, '').slice(0, 4).toUpperCase()}`
const ANONYMIZED_LINE_PREFIX = 'deleted_'
export const anonymizedLineUserId = (userId: string) => `${ANONYMIZED_LINE_PREFIX}${userId}`
export const isAnonymized = (user: { lineUserId: string }) => user.lineUserId.startsWith(ANONYMIZED_LINE_PREFIX)

export function cleanupCutoff(now: Date = new Date()) {
    return new Date(now.getTime() - CLEANUP_PENDING_DAYS * 24 * 60 * 60 * 1000)
}

// 操作紀錄裡的會員暱稱也要清掉（會員審核時記下的 before / after 暱稱），其餘紀錄只存 id，不含個資
export async function scrubAuditPersonalData(tx: Prisma.TransactionClient, userIds: string[]) {
    if (userIds.length === 0) return
    await tx.$executeRaw`
        UPDATE audit_logs
        SET before_val = before_val - 'groupNickname',
            after_val = after_val - 'groupNickname'
        WHERE action_type = 'USER_UPDATE'
          AND target_user_id = ANY(${userIds})`
}

// 有後台操作紀錄的帳號（做過審核、改價、財務等管理員操作）不能整筆刪除：
// 操作紀錄與帳務調整只存操作者的 id，刪掉帳號就查不到是誰做的，請改用「停用」
// - 操作紀錄：操作者是本人、但對象不是自己的（玩家自己下單、退卡、確認退款會記成對象 = 自己，不算）
// - 帳務調整：建立或結清的人（玩家確認收到退款也會記成結清的人，但這種玩家一定下過單，本來就不能刪）
type Db = Pick<Prisma.TransactionClient, '$queryRaw'>

export async function staffRecordUserIds(db: Db, userIds?: string[]): Promise<Set<string>> {
    const ids = userIds ?? null
    const rows = await db.$queryRaw<{ id: string }[]>`
        SELECT actor_user_id AS id FROM audit_logs
        WHERE target_user_id IS DISTINCT FROM actor_user_id
          AND (${ids}::text[] IS NULL OR actor_user_id = ANY(${ids}::text[]))
        UNION
        SELECT created_by FROM order_adjustments
        WHERE ${ids}::text[] IS NULL OR created_by = ANY(${ids}::text[])
        UNION
        SELECT closed_by FROM order_adjustments
        WHERE closed_by IS NOT NULL AND (${ids}::text[] IS NULL OR closed_by = ANY(${ids}::text[]))`
    return new Set(rows.map((r) => r.id))
}
