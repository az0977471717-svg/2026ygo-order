import { NextResponse } from 'next/server'
import { prisma } from '@/lib/core/prisma'
import { getCurrentShopId } from '@/lib/core/shop'
import { getCurrentUser } from '@/lib/core/current-user'
import { getBoxPhase } from '@/lib/box/box-status'
import { isValidBoxCode } from '@/lib/box/catalog'
import { serverErrorMessage } from '@/lib/core/api-error'
import { playerBoxTiming } from '@/lib/shop/shop-rules'
import { buyable, shopStock } from '@/lib/shop/shop-stock'

// 卡盒頁的即時資料（卡表已預先渲染在頁面裡，這裡不再回傳）：
// - 卡盒目前狀態（覆蓋頁面快取中可能較舊的狀態，例如剛公布配卡）；預購結束後改看群內現貨（lib/shop/shop-rules playerBoxTiming）
// - 自己在這盒「現在下單會進的那個販售」的明細（只帶品項與號碼牌）：預購期間是預購，現貨期間是群內現貨
//   preorderQty：預購配到（或還在排）的張數，現貨期間卡盒頁連到我的訂單用
// - 現貨期間（群內現貨開放中、公布時間已到）每個品項買得到的張數與價格；預約中、停止後不回傳
//   leftovers / leftoverPrices 沿用舊名（卡盒頁的現貨區）；沒價格的品項不賣、不列
export async function GET(_request: Request, { params }: { params: Promise<{ code: string }> }) {
    try {
        const { code } = await params
        if (!isValidBoxCode(code)) {
            return NextResponse.json({ success: false, error: '找不到此盒' }, { status: 404 })
        }

        const shopId = await getCurrentShopId()
        const sales = await prisma.sale.findMany({
            where: { box: { shopId, code }, kind: { in: ['PREORDER', 'SHOP'] } },
            select: {
                id: true,
                boxId: true,
                kind: true,
                status: true,
                openAt: true,
                closeAt: true,
                allocatedAt: true,
                pricesLockedAt: true,
                leftoverClosedAt: true,
            },
        })
        const preorder = sales.find((s) => s.kind === 'PREORDER') ?? null
        const shop = sales.find((s) => s.kind === 'SHOP') ?? null
        const box = playerBoxTiming(preorder, shop)
        // 準備中（未公開）、群內現貨沒開的卡盒對玩家來說不存在
        if (!box) {
            return NextResponse.json({ success: false, error: '找不到此盒' }, { status: 404 })
        }
        const isShop = getBoxPhase(box) === 'LEFTOVER'
        const saleId = isShop ? shop!.id : preorder?.id

        const user = await getCurrentUser()
        const [tickets, preorderQty, stock] = await Promise.all([
            user && saleId
                ? prisma.orderCardTicket.findMany({
                      where: { status: 'ACTIVE', order: { saleId, userId: user.id } },
                      orderBy: [{ ticketNo: 'asc' }, { id: 'asc' }],
                      select: { skuId: true, ticketNo: true },
                  })
                : [],
            user && isShop && preorder ? prisma.orderCardTicket.count({ where: { status: 'ACTIVE', order: { saleId: preorder.id, userId: user.id } } }) : 0,
            isShop ? shopStock(prisma, shop!.boxId) : null,
        ])

        const leftovers: Record<number, number> = {}
        const leftoverPrices: Record<number, number> = {}
        for (const [skuId, s] of stock ?? []) {
            if (!buyable(s)) continue
            leftovers[skuId] = s.qty
            leftoverPrices[skuId] = s.price
        }

        return NextResponse.json({
            success: true,
            box,
            tickets,
            preorderQty,
            leftovers: stock ? leftovers : null,
            leftoverPrices,
            unpricedLeftovers: [],
        })
    } catch (error) {
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}
