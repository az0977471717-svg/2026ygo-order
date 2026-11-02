import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { getSessionUserId } from '@/lib/session'

// 從登入 cookie 取得目前玩家；未登入或 cookie 無效時回傳 null
export async function getCurrentUser() {
    const userId = await getSessionUserId()
    if (!userId) return null
    return prisma.user.findUnique({ where: { id: userId } })
}

// 後台 API 共用的權限檢查：必須是已核准的管理員
// 用法：const auth = await requireAdmin(); if ('error' in auth) return auth.error
export async function requireAdmin() {
    const user = await getCurrentUser()
    if (!user) {
        return { error: NextResponse.json({ success: false, error: '請先登入' }, { status: 401 }) }
    }
    if (user.role !== 'ADMIN' || user.status !== 'APPROVED') {
        return { error: NextResponse.json({ success: false, error: '沒有管理員權限' }, { status: 403 }) }
    }
    return { user }
}

// 環境變數 ADMIN_LINE_USER_IDS（逗號分隔）列出的 LINE 帳號，登入時自動成為管理員
export function isConfiguredAdmin(lineUserId: string) {
    return (process.env.ADMIN_LINE_USER_IDS ?? '')
        .split(',')
        .map((id) => id.trim())
        .filter(Boolean)
        .includes(lineUserId)
}
