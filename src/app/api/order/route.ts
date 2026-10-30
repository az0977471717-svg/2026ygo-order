import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { getCurrentUser } from '@/lib/current-user'

const MAX_QTY_PER_SKU = 99

export async function POST(request: Request) {
    try {
        const body = await request.json()
        const { boxId, items } = body // items 格式: [{ skuId: number, qty: number }]

        // 1. 參數驗證
        const boxIdNum = Number(boxId)
        if (!Number.isInteger(boxIdNum) || !Array.isArray(items)) {
            return NextResponse.json({ success: false, error: '缺少必要參數或格式錯誤' }, { status: 400 })
        }

        const orderItems: { skuId: number; qty: number }[] = []
        for (const item of items) {
            const skuId = Number(item?.skuId)
            const qty = Number(item?.qty)
            if (!Number.isInteger(skuId) || !Number.isInteger(qty) || qty < 0 || qty > MAX_QTY_PER_SKU) {
                return NextResponse.json(
                    { success: false, error: `品項格式錯誤，每個品項張數需為 0 ~ ${MAX_QTY_PER_SKU} 的整數` },
                    { status: 400 }
                )
            }
            if (qty > 0) orderItems.push({ skuId, qty })
        }

        if (orderItems.length === 0) {
            return NextResponse.json({ success: false, error: '請至少選擇一張卡' }, { status: 400 })
        }

        // 2. 玩家身分由伺服器端決定，不信任前端傳來的 lineUserId
        const user = await getCurrentUser()
        if (!user) {
            return NextResponse.json({ success: false, error: '找不到該玩家身分' }, { status: 404 })
        }
        if (user.status !== 'APPROVED') {
            return NextResponse.json({ success: false, error: '玩家尚未通過審核，無法預購' }, { status: 403 })
        }

        // 3. 卡盒必須是開放狀態且在預購期間內
        const box = await prisma.box.findUnique({ where: { id: boxIdNum } })
        if (!box) {
            return NextResponse.json({ success: false, error: '找不到此卡盒' }, { status: 404 })
        }
        const now = new Date()
        if (box.status !== 'OPEN' || now < box.openAt || now > box.closeAt) {
            return NextResponse.json({ success: false, error: '此卡盒目前不在預購期間' }, { status: 409 })
        }

        // 4. 所有 SKU 必須屬於這個卡盒
        const skuIds = [...new Set(orderItems.map((i) => i.skuId))]
        const validSkuCount = await prisma.cardSku.count({
            where: { id: { in: skuIds }, card: { boxId: box.id } },
        })
        if (validSkuCount !== skuIds.length) {
            return NextResponse.json({ success: false, error: '包含不屬於此卡盒的品項' }, { status: 400 })
        }

        // 5. 在同一個交易中建立訂單與號碼牌，任何一步失敗就全部回滾
        const createdCount = await prisma.$transaction(async (tx) => {
            // upsert 避免同一玩家同時送出時撞到 (boxId, userId) 唯一鍵
            const order = await tx.order.upsert({
                where: { boxId_userId: { boxId: box.id, userId: user.id } },
                update: {},
                create: { boxId: box.id, userId: user.id },
            })

            // 每一張卡產生一筆獨立的號碼牌
            const ticketsData = orderItems.flatMap(({ skuId, qty }) =>
                Array.from({ length: qty }, () => ({
                    orderId: order.id,
                    skuId,
                    status: 'ACTIVE',
                }))
            )
            const result = await tx.orderCardTicket.createMany({ data: ticketsData })
            return result.count
        })

        return NextResponse.json({ success: true, message: `預購提交成功，已取得 ${createdCount} 張號碼牌！` })
    } catch (error: any) {
        return NextResponse.json({ success: false, error: error.message }, { status: 500 })
    }
}
