import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireAdmin } from '@/lib/current-user'
import { pendingReturnWhere } from '@/lib/returns'
import { serverErrorMessage } from '@/lib/api-error'

// 後台首頁用的總覽：卡盒清單（只帶基本欄位）、各盒待審核退卡數、待審核會員數
// 詳細資料（需求明細、退卡清單、會員清單）由各功能頁自己載入
export async function GET() {
    try {
        const auth = await requireAdmin()
        if ('error' in auth) return auth.error

        const [boxes, pendingMembers, returnTickets, openAdjustments] = await Promise.all([
            prisma.box.findMany({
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
            prisma.user.count({ where: { status: 'PENDING' } }),
            prisma.orderCardTicket.findMany({
                where: pendingReturnWhere(),
                select: { order: { select: { boxId: true } } },
            }),
            // 未結清的退款 / 補收（財務按鈕的提醒數字）
            prisma.orderAdjustment.count({ where: { status: 'OPEN' } }),
        ])

        const returnsByBox = new Map<number, number>()
        for (const t of returnTickets) {
            returnsByBox.set(t.order.boxId, (returnsByBox.get(t.order.boxId) ?? 0) + 1)
        }

        return NextResponse.json({
            success: true,
            pendingMembers,
            openAdjustments,
            // 已封存的排到最後
            boxes: boxes
                .map(({ id, ...b }) => ({ ...b, pendingReturns: returnsByBox.get(id) ?? 0 }))
                .sort((a, b) => Number(a.status === 'ARCHIVED') - Number(b.status === 'ARCHIVED')),
        })
    } catch (error: any) {
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}
