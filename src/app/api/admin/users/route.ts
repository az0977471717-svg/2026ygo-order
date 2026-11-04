import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireAdmin } from '@/lib/current-user'
import { CLEANUP_PENDING_DAYS, cleanupCutoff, isAnonymized } from '@/lib/member-cleanup'

// 會員清單：待審核的排最前面
// orderCount：下過單的卡盒數（0 = 可以直接刪除；> 0 = 只能清除個資）
// anonymized：已清除個資
export async function GET() {
    try {
        const auth = await requireAdmin()
        if ('error' in auth) return auth.error

        const users = await prisma.user.findMany({
            orderBy: { createdAt: 'desc' },
            include: { _count: { select: { orders: true } } },
        })
        const order: Record<string, number> = { PENDING: 0, APPROVED: 1, DISABLED: 2 }
        users.sort((a, b) => (order[a.status] ?? 9) - (order[b.status] ?? 9))

        // 批次清除的對象數量（條件與 /api/admin/users/cleanup 相同）
        const cutoff = cleanupCutoff()
        const cleanupCount = users.filter(
            (u) => u.status === 'PENDING' && u._count.orders === 0 && u.createdAt < cutoff
        ).length

        return NextResponse.json({
            success: true,
            cleanupDays: CLEANUP_PENDING_DAYS,
            cleanupCount,
            users: users.map(({ _count, ...u }) => ({ ...u, orderCount: _count.orders, anonymized: isAnonymized(u) })),
        })
    } catch (error: any) {
        return NextResponse.json({ success: false, error: error.message }, { status: 500 })
    }
}
