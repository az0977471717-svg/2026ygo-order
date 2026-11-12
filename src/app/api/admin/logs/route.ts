import { NextResponse } from 'next/server'
import { prisma } from '@/lib/core/prisma'
import { requireAdmin } from '@/lib/core/current-user'
import { describeLogs, logFilterOptions, logWhere, parseLogFilters, retentionStatus } from '@/lib/audit/query'
import { serverErrorMessage } from '@/lib/core/api-error'

// 操作紀錄列表（只有管理員）：最新的在前，一次 PAGE_SIZE 筆
// query：box（卡盒 id 或 none）、actor（操作人 id）、category（分類）、players=1（包含群友的操作）、cursor（上一頁最後一筆的 id）
// 第一頁（沒有 cursor）另外帶篩選選單與保留期限狀態
const PAGE_SIZE = 50

export async function GET(request: Request) {
    try {
        const auth = await requireAdmin()
        if ('error' in auth) return auth.error
        const shopId = auth.user.shopId

        const params = new URL(request.url).searchParams
        const filters = parseLogFilters(params)
        const cursor = params.get('cursor')
        const where = logWhere(shopId, filters)

        // 多拿一筆判斷還有沒有下一頁
        const raw = await prisma.auditLog.findMany({
            where: cursor && /^\d+$/.test(cursor) ? { AND: [where, { id: { lt: Number(cursor) } }] } : where,
            orderBy: { id: 'desc' },
            take: PAGE_SIZE + 1,
        })
        const hasMore = raw.length > PAGE_SIZE
        const logs = await describeLogs(shopId, raw.slice(0, PAGE_SIZE))

        const first = !cursor
        const [options, retention] = first ? await Promise.all([logFilterOptions(shopId), retentionStatus(shopId)]) : [null, null]

        return NextResponse.json(
            {
                success: true,
                logs,
                nextCursor: hasMore ? logs[logs.length - 1].id : null,
                ...(first ? { options, retention } : {}),
            },
            { headers: { 'Cache-Control': 'no-store' } }
        )
    } catch (error) {
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}
