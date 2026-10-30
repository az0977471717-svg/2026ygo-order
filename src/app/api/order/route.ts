import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'

export async function POST(request: Request) {
    try {
        const body = await request.json()
        const { lineUserId, boxId, items } = body // items 格式: [{ skuId: number, qty: number }]

        if (!lineUserId || !boxId || !items) {
            return NextResponse.json({ success: false, error: '缺少必要參數' }, { status: 400 })
        }

        // 1. 取得或確認測試玩家存在
        const user = await prisma.user.findUnique({
            where: { lineUserId },
        })

        if (!user) {
            return NextResponse.json({ success: false, error: '找不到該玩家身分' }, { status: 404 })
        }

        // 2. 建立或取得該玩家在此盒的訂單主檔
        let order = await prisma.order.findUnique({
            where: {
                boxId_userId: {
                    boxId: Number(boxId),
                    userId: user.id,
                },
            },
        })

        if (!order) {
            order = await prisma.order.create({
                data: {
                    boxId: Number(boxId),
                    userId: user.id,
                },
            })
        }

        // 3. 針對每個選購的品項與張數，為每一張產生獨立的號碼牌
        for (const item of items) {
            const { skuId, qty } = item
            if (qty > 0) {
                // 建立對應張數的號碼牌
                const ticketsData = Array.from({ length: qty }).map(() => ({
                    orderId: order.id,
                    skuId: Number(skuId),
                    status: 'ACTIVE',
                }))
                await prisma.orderCardTicket.createMany({
                    data: ticketsData,
                })
            }
        }

        return NextResponse.json({ success: true, message: '預購提交成功，已取得號碼牌！' })
    } catch (error: any) {
        return NextResponse.json({ success: false, error: error.message }, { status: 500 })
    }
}