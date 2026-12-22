import { shopSaleWhere } from '@/lib/core/shop'
import { NextResponse } from 'next/server'
import { prisma } from '@/lib/core/prisma'
import { getCurrentUser } from '@/lib/core/current-user'
import { getBoxPhase } from '@/lib/box/box-status'
import { sellableLeftovers } from '@/lib/inventory/inventory'
import { isValidBoxCode } from '@/lib/box/catalog'
import { serverErrorMessage } from '@/lib/core/api-error'

// 卡盒頁的即時資料（卡表已預先渲染在頁面裡，這裡不再回傳）：
// - 卡盒目前狀態（覆蓋頁面快取中可能較舊的狀態，例如剛公布配卡）
// - 自己在這盒的明細（只帶品項與號碼牌）
// - 剩卡加購期間每個品項的剩餘張數；價格定版後，還沒定價的剩卡列在 unpricedLeftovers（顯示但不能買）
//   群內剩卡加購關閉（leftoverClosedAt）時不回傳剩卡，卡盒頁顯示「剩卡已停止加購」
export async function GET(_request: Request, { params }: { params: Promise<{ code: string }> }) {
    try {
        const { code } = await params
        if (!isValidBoxCode(code)) {
            return NextResponse.json({ success: false, error: '找不到此盒' }, { status: 404 })
        }

        // 這盒的販售（目前一盒一次販售）；box.id = 販售 id
        const box = await prisma.sale.findFirst({
            where: await shopSaleWhere(code),
            select: {
                id: true,
                status: true,
                openAt: true,
                closeAt: true,
                allocatedAt: true,
                pricesLockedAt: true,
                leftoverClosedAt: true,
            },
        })
        // 準備中（未公開）的卡盒對玩家來說不存在
        if (!box || box.status === 'DRAFT') {
            return NextResponse.json({ success: false, error: '找不到此盒' }, { status: 404 })
        }

        const user = await getCurrentUser()
        const [tickets, leftovers] = await Promise.all([
            user
                ? prisma.orderCardTicket.findMany({
                      where: { status: 'ACTIVE', order: { saleId: box.id, userId: user.id } },
                      orderBy: [{ ticketNo: 'asc' }, { id: 'asc' }],
                      select: { skuId: true, ticketNo: true },
                  })
                : [],
            getBoxPhase(box) === 'LEFTOVER' ? (box.leftoverClosedAt ? new Map<number, number>() : sellableLeftovers(prisma, box.id)) : null,
        ])

        const leftoverSaleItems =
            leftovers && leftovers.size > 0
                ? await prisma.saleItem.findMany({
                      where: { saleId: box.id, skuId: { in: [...leftovers.keys()] } },
                      select: { skuId: true, referencePrice: true },
                  })
                : []
        const leftoverPrices: Record<number, number> = {}
        const unpricedLeftovers: number[] = []
        for (const s of leftoverSaleItems) {
            if (s.referencePrice !== null) leftoverPrices[s.skuId] = s.referencePrice
            else if (box.pricesLockedAt) unpricedLeftovers.push(s.skuId)
        }

        const { id: _id, ...status } = box
        void _id
        return NextResponse.json({
            success: true,
            box: status,
            tickets,
            leftovers: leftovers ? Object.fromEntries(leftovers) : null,
            leftoverPrices,
            unpricedLeftovers,
        })
    } catch (error) {
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}
