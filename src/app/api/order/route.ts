import { NextResponse } from 'next/server'
import { prisma } from '@/lib/core/prisma'
import { getCurrentUser } from '@/lib/core/current-user'
import { OrderConflict, parseOrderItems, placeOrder } from '@/lib/order/place-order'
import { serverErrorMessage } from '@/lib/core/api-error'
import { revalidateLobbyLeftovers } from '@/lib/order/lobby-leftovers'
import { parseSubmissionKey } from '@/lib/order/submission'
import { getCurrentShopId } from '@/lib/core/shop'
import { getBoxPhase } from '@/lib/box/box-status'
import { playerBoxTiming } from '@/lib/shop/shop-rules'
import { ShopPriceChanged, parseSeenPrices, placeShopOrder } from '@/lib/shop/place-shop-order'
import { playerRateLimit } from '@/lib/core/rate-limit'

// 群友下單：預購（lib/order/place-order）；預購結束後、群內現貨開放中是買現貨（lib/shop/place-shop-order）
// 買現貨要帶 prices（畫面上看到的價格 { 品項 id: 價格 }），店長剛改價時回 409、code = PRICE_CHANGED
export async function POST(request: Request) {
    try {
        const body = await request.json()
        // items 格式: [{ skuId: number, qty: number }]；submissionKey：冪等鍵，重送時沿用（lib/order/submission）
        const { boxId, items } = body

        // 1. 參數驗證
        const boxIdNum = Number(boxId)
        if (!Number.isInteger(boxIdNum)) {
            return NextResponse.json({ success: false, error: '缺少必要參數或格式錯誤' }, { status: 400 })
        }
        const parsed = parseOrderItems(items)
        if ('error' in parsed) return NextResponse.json({ success: false, error: parsed.error }, { status: 400 })
        const submissionKey = parseSubmissionKey(body.submissionKey)
        if (submissionKey === undefined) {
            return NextResponse.json({ success: false, error: '缺少必要參數或格式錯誤' }, { status: 400 })
        }

        // 2. 玩家身分由登入 cookie 決定，且必須是管理員核准過的群組成員
        const user = await getCurrentUser()
        if (!user) {
            return NextResponse.json({ success: false, error: '請先使用 LINE 登入' }, { status: 401 })
        }
        const limited = await playerRateLimit(user)
        if (limited) return limited
        if (user.status !== 'APPROVED') {
            return NextResponse.json({ success: false, error: '帳號尚未通過店長審核，無法預購' }, { status: 403 })
        }

        // 3. 建立訂單與號碼牌（卡盒必須在可下單期間）
        // 前端送的是卡盒 id：預購還在進行就是預購；預購結束後（或沒有預購）群內現貨開放中就是買現貨（跟卡盒頁同一套判斷）
        const sales = await prisma.sale.findMany({
            where: { boxId: boxIdNum, box: { shopId: await getCurrentShopId() }, kind: { in: ['PREORDER', 'SHOP'] } },
            select: { id: true, kind: true, status: true, openAt: true, closeAt: true, allocatedAt: true, pricesLockedAt: true, leftoverClosedAt: true },
        })
        const sale = sales.find((s) => s.kind === 'PREORDER') ?? null
        const shop = sales.find((s) => s.kind === 'SHOP') ?? null
        const timing = playerBoxTiming(sale, shop)
        if (!timing) return NextResponse.json({ success: false, error: '找不到此卡盒' }, { status: 404 })
        if (shop && getBoxPhase(timing) === 'LEFTOVER') {
            const seenPrices = parseSeenPrices(body.prices)
            if (!seenPrices) return NextResponse.json({ success: false, error: '頁面版本太舊，請重新整理後再選' }, { status: 400 })
            const r = await placeShopOrder({
                userId: user.id,
                shopSaleId: shop.id,
                boxId: boxIdNum,
                items: parsed.items,
                seenPrices,
                actorUserId: user.id,
                submissionKey,
            })
            revalidateLobbyLeftovers()
            return NextResponse.json({
                success: true,
                message: `買到 ${r.createdCount} 張現貨（號碼牌 #${r.ticketNo}，現貨第 ${r.round} 張訂單）。\n現在就可以到「我的訂單」結帳。`,
            })
        }
        if (!sale) return NextResponse.json({ success: false, error: '現貨目前不開放購買，請重新整理' }, { status: 409 })
        const { phase, ticketNo, createdCount, afterCheckout } = await placeOrder({
            userId: user.id,
            saleId: sale.id,
            items: parsed.items,
            actorUserId: user.id,
            submissionKey,
        })

        // 剩卡加購：大廳的剩卡數立刻更新
        if (phase !== 'OPEN') revalidateLobbyLeftovers()
        const kind = phase === 'OPEN' ? '預購' : '現貨加購'
        return NextResponse.json({
            success: true,
            message:
                `${kind}提交成功！號碼牌 #${ticketNo}，共 ${createdCount} 張卡。` +
                (afterCheckout ? '\n先前已結帳，新買的現貨請到「我的訂單」按「補結帳」。' : ''),
        })
    } catch (error) {
        if (error instanceof OrderConflict) {
            const code = error instanceof ShopPriceChanged ? error.code : undefined
            return NextResponse.json({ success: false, error: error.message, code }, { status: error.status })
        }
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}
