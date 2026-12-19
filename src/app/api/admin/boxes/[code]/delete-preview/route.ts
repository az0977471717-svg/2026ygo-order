// 刪除型錄前的預覽：有訂單時列出會一起刪掉的（群友、訂單、號碼牌、退卡、補退款）與是否已定版（lib/box/box-delete）
import { NextResponse } from 'next/server'
import { prisma } from '@/lib/core/prisma'
import { requireAdmin } from '@/lib/core/current-user'
import { getCurrentShopId, shopBoxWhere } from '@/lib/core/shop'
import { summarizeBoxOrders } from '@/lib/box/box-delete'
import { serverErrorMessage } from '@/lib/core/api-error'

export async function GET(_request: Request, { params }: { params: Promise<{ code: string }> }) {
    try {
        const auth = await requireAdmin()
        if ('error' in auth) return auth.error
        const { code } = await params
        const box = await prisma.box.findUnique({ where: await shopBoxWhere(code), select: { id: true } })
        if (!box) return NextResponse.json({ success: false, error: '找不到此卡盒' }, { status: 404 })
        const summary = await summarizeBoxOrders(prisma, await getCurrentShopId(), box.id)
        return NextResponse.json({ success: true, summary })
    } catch (error) {
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}
