import { NextResponse } from 'next/server'
import { prisma } from '@/lib/core/prisma'
import { requireAdmin } from '@/lib/core/current-user'
import { CLEANUP_PENDING_DAYS, cleanupCutoff, scrubAuditPersonalData, staffRecordUserIds } from '@/lib/members/member-cleanup'
import { serverErrorMessage } from '@/lib/core/api-error'
import { deleteMemberTerms } from '@/lib/box-preorder/private'

// 批次清除：移除這家店「待審核超過 CLEANUP_PENDING_DAYS 天、且從來沒在這家店下過單」的成員
// （例如用 LINE 登入過但不是群友的人），不用一個一個刪；沒有加入其他店、也沒有任何訂單的帳號整筆刪除
// 對方之後再用 LINE 登入，會重新建立帳號並從待審核開始
export async function POST() {
    try {
        const auth = await requireAdmin()
        if ('error' in auth) return auth.error

        const shopId = auth.user.shopId
        const deleted = await prisma.$transaction(async (tx) => {
            // 有後台操作紀錄（審核、改價、調整帳）的帳號不可整筆刪除，排除在外
            const staffIds = [...(await staffRecordUserIds(tx))]
            // 一條 SQL 刪除並回傳實際刪掉的 id：刪除當下才判斷條件，剛好被核准或下單的帳號不會被刪，
            // 也不會被清掉操作紀錄裡的暱稱、不會被記成已刪除
            const removed = await tx.$queryRaw<{ id: string }[]>`
                DELETE FROM shop_members m
                WHERE m.shop_id = ${shopId}
                  AND m.status = 'PENDING'
                  AND m.role = 'PLAYER'
                  AND m.created_at < ${cleanupCutoff()}
                  AND NOT (m.user_id = ANY(${staffIds}::text[]))
                  AND NOT EXISTS (
                      SELECT 1 FROM orders o
                      JOIN sales s ON s.id = o.sale_id
                      JOIN boxes b ON b.id = s.box_id
                      WHERE o.user_id = m.user_id AND b.shop_id = ${shopId}
                  )
                RETURNING m.user_id AS id`
            const ids = removed.map((r) => r.id)
            if (ids.length === 0) return 0
            await deleteMemberTerms(tx, ids)
            await tx.$executeRaw`
                DELETE FROM users u
                WHERE u.id = ANY(${ids})
                  AND NOT EXISTS (SELECT 1 FROM shop_members m WHERE m.user_id = u.id)
                  AND NOT EXISTS (SELECT 1 FROM orders o WHERE o.user_id = u.id)`

            await scrubAuditPersonalData(tx, ids)
            // 紀錄不存名稱等個資，只記數量與 id
            await tx.auditLog.create({
                data: {
                    shopId,
                    actorUserId: auth.user.id,
                    actionType: 'USER_CLEANUP',
                    afterVal: { days: CLEANUP_PENDING_DAYS, deleted: ids.length, userIds: ids },
                },
            })
            return ids.length
        })

        return NextResponse.json({
            success: true,
            deleted,
            message: deleted > 0 ? `已刪除 ${deleted} 個待審核超過 ${CLEANUP_PENDING_DAYS} 天的帳號` : '沒有需要清除的帳號',
        })
    } catch (error) {
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}
