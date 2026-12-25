import 'server-only'

import { NextResponse } from 'next/server'
import { prisma } from '@/lib/core/prisma'
import { getSession, sessionVersionMatches } from '@/lib/core/session'
import { getCurrentShopId } from '@/lib/core/shop'
import { isAdmin, isStaff } from '@/lib/core/roles'
import { isAnonymized } from '@/lib/members/member-cleanup'

// 目前登入者 = 使用者（LINE 帳號）+ 在目前這家店的成員身分（暱稱、角色、狀態）
export type CurrentUser = {
    id: string
    lineUserId: string
    lineDisplayName: string
    createdAt: Date
    shopId: string
    groupNickname: string | null
    role: string
    status: string
}

// 從登入 cookie 取得目前玩家；未登入、cookie 無效、還不是這家店的成員，或已清除個資時回傳 null
export async function getCurrentUser(): Promise<CurrentUser | null> {
    const session = await getSession()
    if (!session) return null
    const userId = session.userId
    const shopId = await getCurrentShopId()
    const member = await prisma.shopMember.findUnique({
        where: { shopId_userId: { shopId, userId } },
        include: { user: true },
    })
    if (!member) return null
    // 已清除個資的帳號：舊的登入 cookie（最長 30 天）立刻失效，不能再看訂單
    if (isAnonymized(member.user)) return null
    // 管理員按過「強制重新登入」：登入版本對不上，舊 cookie 失效
    if (!sessionVersionMatches(session, member.user.sessionVersion)) return null
    return {
        id: member.user.id,
        lineUserId: member.user.lineUserId,
        lineDisplayName: member.user.lineDisplayName,
        createdAt: member.user.createdAt,
        shopId,
        groupNickname: member.groupNickname,
        role: member.role,
        status: member.status,
    }
}

// 登入時建立或更新使用者，並確保是目前這家店的成員
// - user：LINE 帳號資料（lineDisplayName 每次登入更新）
// - member.create：第一次加入這家店時的身分；member.update：每次登入都套用（例如設定檔指定的管理員）
export async function upsertMemberOnLogin(
    user: { lineUserId: string; lineDisplayName: string; updateDisplayName?: boolean },
    member: {
        create?: { groupNickname?: string | null; role?: string; status?: string }
        update?: { role?: string; status?: string }
    } = {},
) {
    const shopId = await getCurrentShopId()
    return prisma.$transaction(async (tx) => {
        const u = await tx.user.upsert({
            where: { lineUserId: user.lineUserId },
            update: user.updateDisplayName === false ? {} : { lineDisplayName: user.lineDisplayName },
            create: { lineUserId: user.lineUserId, lineDisplayName: user.lineDisplayName },
        })
        const m = await tx.shopMember.upsert({
            where: { shopId_userId: { shopId, userId: u.id } },
            update: member.update ?? {},
            create: { shopId, userId: u.id, ...member.create, ...member.update },
        })
        return { id: u.id, role: m.role, status: m.status, sessionVersion: u.sessionVersion }
    })
}

// 後台 API 共用的權限檢查（角色規則見 lib/core/roles.ts）
// 用法：const auth = await requireAdmin(); if ('error' in auth) return auth.error
// - requireAdmin：只有管理員（卡盒設定、定價、會員停用與角色、維護模式等）
// - requireStaff：管理員或助手（開盒配卡、分卡、退卡、記帳、露天等日常工作）
async function requireRole(check: (u: CurrentUser) => boolean) {
    const user = await getCurrentUser()
    if (!user) {
        return { error: NextResponse.json({ success: false, error: '請先登入' }, { status: 401 }) }
    }
    if (!check(user)) {
        // 助手用到只有管理員能做的功能時，講清楚原因
        const error = isStaff(user) ? '只有管理員可以使用這個功能' : '沒有後台權限'
        return { error: NextResponse.json({ success: false, error }, { status: 403 }) }
    }
    return { user }
}

export const requireAdmin = () => requireRole(isAdmin)
export const requireStaff = () => requireRole(isStaff)

// 環境變數 ADMIN_LINE_USER_IDS（逗號分隔）列出的 LINE 帳號，登入時自動成為這家店的管理員
export function isConfiguredAdmin(lineUserId: string) {
    return (process.env.ADMIN_LINE_USER_IDS ?? '')
        .split(',')
        .map((id) => id.trim())
        .filter(Boolean)
        .includes(lineUserId)
}
