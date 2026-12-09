import { getCurrentShopId, shopSaleWhere } from '@/lib/core/shop'
import { NextResponse } from 'next/server'
import { prisma } from '@/lib/core/prisma'
import { requireStaff } from '@/lib/core/current-user'
import { serverErrorMessage } from '@/lib/core/api-error'

// 全部確認為正確：清掉這盒所有「預填、還沒確認」的標記，開出張數不變
// 給「這些張數其實早就核對過了」的情況用（例如之前開盒時沒逐張按 ✓）；寫入操作紀錄
export async function POST(_request: Request, { params }: { params: Promise<{ code: string }> }) {
    try {
        const auth = await requireStaff()
        if ('error' in auth) return auth.error

        const box = await prisma.sale.findFirst({ where: await shopSaleWhere((await params).code), select: { id: true, boxId: true } })
        if (!box) return NextResponse.json({ success: false, error: '找不到此卡盒' }, { status: 404 })

        const updated = await prisma.saleItem.updateMany({
            where: { saleId: box.id, pulledQtyPrefilled: true },
            data: { pulledQtyPrefilled: false },
        })
        if (updated.count > 0) {
            await prisma.auditLog.create({
                data: { shopId: await getCurrentShopId(), boxId: box.boxId, saleId: box.id, actorUserId: auth.user.id, actionType: 'PULLED_QTY_PREFILL_CONFIRM_ALL', afterVal: { confirmed: updated.count } },
            })
        }
        return NextResponse.json({ success: true, message: `已確認 ${updated.count} 項預填的開出張數` })
    } catch (error) {
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}
