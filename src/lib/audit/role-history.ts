// 從「修改會員」（USER_UPDATE）的操作紀錄推算某個時間點的角色，不用另外存歷史
// 每次改角色都會記下改之前 / 改之後的 role：
// - 時間點之前最近的一次變更 → 用「改之後」的角色
// - 之前沒有變更 → 用之後第一次變更的「改之前」角色
// - 都沒有 → 從沒改過，用目前的角色
// 例外：寫在環境變數的店主每次登入自動恢復管理員、不留紀錄，但店主一直是管理員，不影響

export type RoleChange = { at: Date; from: string; to: string }

// USER_UPDATE 的 before / after → 角色變更（沒改角色或舊紀錄沒有 role 欄位的回傳 null）
export function toRoleChange(at: Date, beforeVal: unknown, afterVal: unknown): RoleChange | null {
    const from = (beforeVal as { role?: unknown } | null)?.role
    const to = (afterVal as { role?: unknown } | null)?.role
    if (typeof from !== 'string' || typeof to !== 'string' || from === to) return null
    return { at, from, to }
}

// changes 需依時間由舊到新
export function roleAt(changes: RoleChange[], at: Date, currentRole: string | null): string | null {
    let role: string | null = null
    for (const c of changes) {
        if (c.at <= at) role = c.to
        else return role ?? c.from
    }
    return role ?? currentRole
}

const STAFF_RANK: Record<string, number> = { ADMIN: 2, ASSISTANT: 1 }

// 曾經當過的最高後台角色（目前已不是後台人員時，篩選選單標示「曾任助手」）
export function pastStaffRole(changes: RoleChange[]): string | null {
    let best: string | null = null
    for (const r of changes.flatMap((c) => [c.from, c.to])) {
        if ((STAFF_RANK[r] ?? 0) > (best ? STAFF_RANK[best] : 0)) best = r
    }
    return best
}
