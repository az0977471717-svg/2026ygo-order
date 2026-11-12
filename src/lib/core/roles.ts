// 角色與權限規則（伺服器與瀏覽器共用，不可 import prisma）
//
// 角色（shop_members.role）：
// - PLAYER：一般群友
// - ASSISTANT：助手，後台日常工作（開盒配卡、分卡、退卡、代加剩卡、記帳、露天、核准新會員）
// - ADMIN：管理員，完整權限；另外只有管理員能做：卡盒設定與卡表、定價與定版、剩卡停售、
//   停用 / 刪除會員與清除個資、設定角色、維護模式
// 寫在環境變數 ADMIN_LINE_USER_IDS 的管理員（店主）每次登入自動恢復管理員，後台不能改他的角色

export type Role = 'PLAYER' | 'ASSISTANT' | 'ADMIN'
export const ROLES: Role[] = ['PLAYER', 'ASSISTANT', 'ADMIN']
export const ROLE_LABELS: Record<Role, string> = { PLAYER: '一般會員', ASSISTANT: '助手', ADMIN: '管理員' }

type Member = { role: string; status: string } | null | undefined

// 已核准的管理員（完整權限）
export const isAdmin = (m: Member) => m?.role === 'ADMIN' && m.status === 'APPROVED'
// 已核准的管理員或助手（可以進後台）
export const isStaff = (m: Member) => (m?.role === 'ADMIN' || m?.role === 'ASSISTANT') && m.status === 'APPROVED'
// 管理員或助手的身分（不看狀態）：刪除、清除個資前要先改回一般會員
export const isStaffRole = (role: string) => role === 'ADMIN' || role === 'ASSISTANT'

// ---------- 修改會員（審核、暱稱、角色）的權限 ----------

export type MemberUpdate = { status?: string; groupNickname?: string | null; role?: string }

// 檢查這次修改是否允許；允許回傳 null，否則回傳錯誤訊息
// - 助手：只能核准「待審核」的會員、改暱稱；不能停用、不能改任何人的角色（包含自己）
// - 管理員：可以核准 / 停用、改暱稱、設定角色；不能停用自己、不能改自己的角色
// - 任何人都不能改店主（環境變數指定的管理員）的角色
export function checkMemberUpdate(
    actor: { id: string; role: string },
    target: { id: string; role: string; status: string; configuredAdmin: boolean },
    data: MemberUpdate
): string | null {
    const self = actor.id === target.id
    const actorIsAdmin = actor.role === 'ADMIN'

    if (data.role !== undefined) {
        if (!ROLES.includes(data.role as Role)) return '角色值錯誤'
        if (!actorIsAdmin) return '只有管理員可以設定角色'
        if (self) return '不能修改自己的角色'
        if (target.configuredAdmin && data.role !== 'ADMIN') {
            return '這個帳號寫在環境變數 ADMIN_LINE_USER_IDS，下次登入會自動恢復管理員。請先從 Vercel 的環境變數移除，再回來修改'
        }
        // 管理員 / 助手必須是已核准的會員（停用或待審核的先核准）
        const nextStatus = data.status ?? target.status
        if (data.role !== 'PLAYER' && nextStatus !== 'APPROVED') return '請先核准這位會員，再設為助手或管理員'
    }

    if (data.status !== undefined) {
        // 避免把自己停用後被鎖在後台外
        if (self && data.status !== 'APPROVED') return '不能停用自己的帳號'
        if (!actorIsAdmin) {
            const approvingPending = data.status === 'APPROVED' && target.status === 'PENDING'
            if (!approvingPending) return '助手只能核准待審核的會員，停用或重新啟用請找管理員'
        }
        // 停用管理員 / 助手前要先改回一般會員（避免停用後角色還在，重新啟用時又直接有後台權限）
        const nextRole = data.role ?? target.role
        if (data.status === 'DISABLED' && isStaffRole(nextRole)) return '這位是管理員或助手，請先改回一般會員再停用'
    }

    return null
}
