// 下載這盒的訂單資料（CSV，一張號碼牌一列）：刪除型錄前保留資料用（lib/box/box-delete）
import { NextResponse } from 'next/server'
import { prisma } from '@/lib/core/prisma'
import { requireAdmin } from '@/lib/core/current-user'
import { getCurrentShopId, shopBoxWhere } from '@/lib/core/shop'
import { loadOrderCsvTickets, ordersCsvRows } from '@/lib/box/box-delete'
import { toCsv } from '@/lib/audit/csv'
import { serverErrorMessage } from '@/lib/core/api-error'

export async function GET(_request: Request, { params }: { params: Promise<{ code: string }> }) {
    try {
        const auth = await requireAdmin()
        if ('error' in auth) return auth.error
        const { code } = await params
        const box = await prisma.box.findUnique({ where: await shopBoxWhere(code), select: { id: true, code: true } })
        if (!box) return NextResponse.json({ success: false, error: '找不到此卡盒' }, { status: 404 })
        const tickets = await loadOrderCsvTickets(await getCurrentShopId(), box.id, prisma)
        // 檔名日期用台北時間（en-CA 格式是 YYYY-MM-DD）
        const date = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Taipei' })
        return new NextResponse(toCsv(ordersCsvRows(tickets)), {
            headers: {
                'Content-Type': 'text/csv; charset=utf-8',
                'Content-Disposition': `attachment; filename="orders-${encodeURIComponent(box.code)}-${date}.csv"`,
                'Cache-Control': 'no-store',
            },
        })
    } catch (error) {
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}
