import { NextResponse } from 'next/server'
import { prisma } from '@/lib/core/prisma'
import { requireStaff } from '@/lib/core/current-user'
import { pendingReturnWhere } from '@/lib/returns/returns'
import { findStale } from '@/lib/order/overdue'
import { serverErrorMessage } from '@/lib/core/api-error'
import { isAdmin } from '@/lib/core/roles'
import { retentionStatus } from '@/lib/audit/query'

// 後台首頁用的總覽：卡盒清單（只帶基本欄位）、各盒待審核退卡數、待審核會員數
// 詳細資料（需求明細、退卡清單、會員清單）由各功能頁自己載入
export async function GET() {
    try {
        const auth = await requireStaff()
        if ('error' in auth) return auth.error

        const shopId = auth.user.shopId
        const [boxes, pendingMembers, returnTickets, openAdjustments, stale] = await Promise.all([
            prisma.box.findMany({
                where: { shopId },
                orderBy: { releaseDate: 'desc' },
                select: {
                    code: true,
                    name: true,
                    status: true,
                    openAt: true,
                    closeAt: true,
                    allocatedAt: true,
                    leftoverClosedAt: true,
                    id: true,
                },
            }),
            prisma.shopMember.count({ where: { shopId, status: 'PENDING' } }),
            prisma.orderCardTicket.findMany({
                where: { ...pendingReturnWhere(), order: { box: { shopId } } },
                select: { order: { select: { boxId: true } } },
            }),
            // 未結清的退款 / 補收（財務按鈕的提醒數字）
            prisma.orderAdjustment.count({ where: { status: 'OPEN', order: { box: { shopId } } } }),
            // 放太久沒處理：定版超過 7 天沒結帳、退款 / 補收超過 7 天沒結清（名單在財務頁）
            findStale(shopId),
        ])

        const returnsByBox = new Map<number, number>()
        for (const t of returnTickets) {
            returnsByBox.set(t.order.boxId, (returnsByBox.get(t.order.boxId) ?? 0) + 1)
        }

        return NextResponse.json({
            success: true,
            pendingMembers,
            openAdjustments,
            stale: { unpaid: stale.unpaid.length, adjustments: stale.adjustments.length },
            // 一個月內會被定期清除的操作紀錄筆數（只有管理員，提醒先下載）
            auditExpiring: isAdmin(auth.user) ? (await retentionStatus(shopId)).expiringCount : 0,
            // 已封存的排到最後
            boxes: boxes
                .map(({ id, ...b }) => ({ ...b, pendingReturns: returnsByBox.get(id) ?? 0 }))
                .sort((a, b) => Number(a.status === 'ARCHIVED') - Number(b.status === 'ARCHIVED')),
        })
    } catch (error: any) {
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}
