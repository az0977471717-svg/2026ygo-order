import { NextResponse } from 'next/server'
import { prisma } from '@/lib/core/prisma'
import { getCurrentUser } from '@/lib/core/current-user'
import { getCurrentShopId } from '@/lib/core/shop'
import { serverErrorMessage } from '@/lib/core/api-error'
import { BoxConflict } from '@/lib/core/box-lock'
import { isValidBoxCode } from '@/lib/box/catalog'
import { setMyQty } from '@/lib/box-preorder/box-preorder'
import { loadPlayerBoxSale } from '@/lib/box-preorder/player-view'
import { playerRateLimit } from '@/lib/core/rate-limit'

// 群友的整盒預購（即時資料，不快取）
// - GET：全團盒數、目前每盒價、下一階；有登入再帶「我的」（喊幾盒、號碼牌、我的每盒價、結帳狀態）
// - POST：把我的喊盒數改成 qty（喊單中才行；多的發新號碼牌、少的從最後喊的退）  body { qty }

type Params = { params: Promise<{ code: string }> }
const fail = (error: string, status = 400) => NextResponse.json({ success: false, error }, { status })

export async function GET(_request: Request, { params }: Params) {
    try {
        const code = (await params).code
        if (!isValidBoxCode(code)) return fail('找不到這個整盒預購', 404)
        const user = await getCurrentUser()
        const approved = user?.status === 'APPROVED'
        const view = await loadPlayerBoxSale(await getCurrentShopId(), code, approved ? user.id : null)
        if (!view) return fail('找不到這個整盒預購', 404)
        return NextResponse.json({ success: true, sale: view.sale, mine: view.mine, myPrice: view.myPrice, loggedIn: !!user, approved })
    } catch (error) {
        return fail(serverErrorMessage(error), 500)
    }
}

export async function POST(request: Request, { params }: Params) {
    try {
        const user = await getCurrentUser()
        if (!user) return fail('請先使用 LINE 登入', 401)
        const limited = await playerRateLimit(user)
        if (limited) return limited
        if (user.status !== 'APPROVED') return fail('帳號尚未通過店長審核，無法喊盒', 403)
        const code = (await params).code
        if (!isValidBoxCode(code)) return fail('找不到這個整盒預購', 404)
        const body = await request.json().catch(() => ({}))
        const qty = body?.qty
        const shopId = await getCurrentShopId()
        const view = await loadPlayerBoxSale(shopId, code, null)
        if (!view) return fail('找不到這個整盒預購', 404)
        const r = await prisma.$transaction(async (tx) => {
            const result = await setMyQty(tx, { saleId: view.saleId, shopId, userId: user.id, target: qty })
            if (result.orderId !== null && result.before !== result.after) {
                const sale = await tx.sale.findUniqueOrThrow({ where: { id: view.saleId }, select: { boxId: true } })
                await tx.auditLog.create({
                    data: {
                        shopId,
                        boxId: sale.boxId,
                        saleId: view.saleId,
                        actorUserId: user.id,
                        targetUserId: user.id,
                        actionType: 'BOX_QTY_SET',
                        beforeVal: { qty: result.before },
                        afterVal: { qty: result.after },
                    },
                })
            }
            return result
        })
        const fresh = await loadPlayerBoxSale(shopId, code, user.id)
        return NextResponse.json({ success: true, message: r.after === 0 ? '已取消喊盒' : `已喊 ${r.after} 盒`, sale: fresh?.sale, mine: fresh?.mine, myPrice: fresh?.myPrice, loggedIn: true, approved: true })
    } catch (error) {
        if (error instanceof BoxConflict) return fail(error.message, error.status)
        return fail(serverErrorMessage(error), 500)
    }
}
