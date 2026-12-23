import { NextResponse } from 'next/server'
import { prisma } from '@/lib/core/prisma'
import { isConfiguredAdmin, requireStaff } from '@/lib/core/current-user'
import { CLEANUP_PENDING_DAYS, cleanupCutoff, isAnonymized, staffRecordUserIds } from '@/lib/members/member-cleanup'
import { serverErrorMessage } from '@/lib/core/api-error'
import { isAdmin } from '@/lib/core/roles'
import { getMemberTerms } from '@/lib/box-preorder/private'

// 會員清單（這家店的成員）：待審核的排最前面
// createdAt：加入這家店的時間
// orderCount：在這家店下過單的卡盒數（0 = 可以直接刪除；> 0 = 只能清除個資）
// anonymized：已清除個資
// hasStaffRecords：有後台操作紀錄（不能整筆刪除，請改用停用）
// privateTerm：整盒專屬價（機密，只有管理員的回應才有這個欄位；lib/box-preorder/private）
// configuredAdmin：寫在環境變數 ADMIN_LINE_USER_IDS 的管理員（每次登入自動恢復管理員，不能在這裡取消）
export async function GET() {
    try {
        const auth = await requireStaff()
        if ('error' in auth) return auth.error
        const shopId = auth.user.shopId

        const members = await prisma.shopMember.findMany({
            where: { shopId },
            orderBy: { createdAt: 'desc' },
            include: {
                user: { include: { _count: { select: { orders: { where: { sale: { box: { shopId } } } } } } } },
            },
        })
        const users = members.map((m) => ({
            id: m.user.id,
            lineUserId: m.user.lineUserId,
            lineDisplayName: m.user.lineDisplayName,
            groupNickname: m.groupNickname,
            role: m.role,
            status: m.status,
            createdAt: m.createdAt,
            orderCount: m.user._count.orders,
        }))
        const order: Record<string, number> = { PENDING: 0, APPROVED: 1, DISABLED: 2 }
        users.sort((a, b) => (order[a.status] ?? 9) - (order[b.status] ?? 9))
        // 只查沒下過單的（下過單的本來就不能刪，畫面也不顯示刪除鈕）：帶清單才用得到 audit_logs(actor_user_id) 索引，不用掃整張表
        const staff = await staffRecordUserIds(
            prisma,
            users.filter((u) => u.orderCount === 0).map((u) => u.id)
        )

        // 批次清除的對象數量（條件與 /api/admin/users/cleanup 相同）
        const cutoff = cleanupCutoff()
        const cleanupCount = users.filter(
            (u) => u.status === 'PENDING' && u.role === 'PLAYER' && u.orderCount === 0 && !staff.has(u.id) && u.createdAt < cutoff
        ).length

        const terms = isAdmin(auth.user) ? await getMemberTerms(auth.user, prisma, shopId) : null

        return NextResponse.json({
            success: true,
            cleanupDays: CLEANUP_PENDING_DAYS,
            cleanupCount,
            // LINE 帳號 id 只在伺服器判斷用，不回傳（畫面用不到，助手也看得到這支 API）
            users: users.map(({ lineUserId, ...u }) => ({
                ...u,
                anonymized: isAnonymized({ lineUserId }),
                hasStaffRecords: staff.has(u.id),
                configuredAdmin: isConfiguredAdmin(lineUserId),
                ...(terms ? { privateTerm: terms.get(u.id) ?? null } : {}),
            })),
        })
    } catch (error) {
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}
