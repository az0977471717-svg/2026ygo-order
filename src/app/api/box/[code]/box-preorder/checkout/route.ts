import { NextResponse } from 'next/server'
import { prisma } from '@/lib/core/prisma'
import { getCurrentUser } from '@/lib/core/current-user'
import { getCurrentShopId } from '@/lib/core/shop'
import { serverErrorMessage } from '@/lib/core/api-error'
import { BoxConflict } from '@/lib/core/box-lock'
import { BOX_PREORDER } from '@/lib/box-preorder/box-preorder-rules'
import { checkoutBoxOrder } from '@/lib/box-preorder/box-preorder'
import { playerRateLimit } from '@/lib/core/rate-limit'

// 群友結帳整盒預購：金額 = 配到盒數 × 我的每盒價（公布到貨並定版後才能結帳）
// body { expectedTotal }：畫面上看到的金額；跟伺服器算的不同回 409 PRICE_CHANGED（例如店長剛改了你的單價）
export async function POST(request: Request, { params }: { params: Promise<{ code: string }> }) {
    try {
        const user = await getCurrentUser()
        if (!user) return NextResponse.json({ success: false, error: '請先登入' }, { status: 401 })
        const limited = await playerRateLimit(user)
        if (limited) return limited
        if (user.status !== 'APPROVED') return NextResponse.json({ success: false, error: '帳號目前無法結帳' }, { status: 403 })
        const body = await request.json().catch(() => ({}))
        const expectedTotal = body?.expectedTotal
        if (typeof expectedTotal !== 'number' || !Number.isInteger(expectedTotal)) {
            return NextResponse.json({ success: false, error: '缺少確認金額' }, { status: 400 })
        }
        const shopId = await getCurrentShopId()
        const sale = await prisma.sale.findFirst({ where: { kind: BOX_PREORDER, box: { shopId, code: (await params).code } }, select: { id: true, boxId: true } })
        if (!sale) return NextResponse.json({ success: false, error: '找不到這個整盒預購' }, { status: 404 })
        const r = await prisma.$transaction(async (tx) => {
            const result = await checkoutBoxOrder(tx, { saleId: sale.id, shopId, userId: user.id, expectedTotal })
            if ('error' in result) return result
            await tx.auditLog.create({
                data: { shopId, boxId: sale.boxId, saleId: sale.id, actorUserId: user.id, targetUserId: user.id, actionType: 'BOX_CHECKOUT', afterVal: { qty: result.qty, total: result.total } },
            })
            return result
        })
        if ('error' in r) return NextResponse.json({ success: false, error: r.error, code: r.code }, { status: r.status })
        return NextResponse.json({ success: true, message: `結帳完成：${r.qty} 盒，金額 $${r.total.toLocaleString('zh-TW')}，付款後由店長確認收款。` })
    } catch (error) {
        if (error instanceof BoxConflict) return NextResponse.json({ success: false, error: error.message }, { status: error.status })
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}
