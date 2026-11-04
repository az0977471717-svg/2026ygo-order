import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireAdmin } from '@/lib/current-user'
import { CLEANUP_PENDING_DAYS, cleanupCutoff, scrubAuditPersonalData } from '@/lib/member-cleanup'

// 批次清除：刪除「待審核超過 CLEANUP_PENDING_DAYS 天、且從來沒下過單」的帳號
// （例如用 LINE 登入過但不是群友的人），不用一個一個刪
// 對方之後再用 LINE 登入，會重新建立帳號並從待審核開始
export async function POST() {
    try {
        const auth = await requireAdmin()
        if ('error' in auth) return auth.error

        const deleted = await prisma.$transaction(async (tx) => {
            const targets = await tx.user.findMany({
                where: { status: 'PENDING', createdAt: { lt: cleanupCutoff() }, orders: { none: {} } },
                select: { id: true },
            })
            const ids = targets.map((t) => t.id)
            if (ids.length === 0) return 0

            await scrubAuditPersonalData(tx, ids)
            // 條件再寫一次：避免查詢後剛好被核准或下單
            const result = await tx.user.deleteMany({
                where: { id: { in: ids }, status: 'PENDING', orders: { none: {} } },
            })
            // 紀錄不存名稱等個資，只記數量與 id
            await tx.auditLog.create({
                data: {
                    actorUserId: auth.user.id,
                    actionType: 'USER_CLEANUP',
                    afterVal: { days: CLEANUP_PENDING_DAYS, deleted: result.count, userIds: ids },
                },
            })
            return result.count
        })

        return NextResponse.json({
            success: true,
            deleted,
            message: deleted > 0 ? `已刪除 ${deleted} 個待審核超過 ${CLEANUP_PENDING_DAYS} 天的帳號` : '沒有需要清除的帳號',
        })
    } catch (error: any) {
        return NextResponse.json({ success: false, error: error.message }, { status: 500 })
    }
}
