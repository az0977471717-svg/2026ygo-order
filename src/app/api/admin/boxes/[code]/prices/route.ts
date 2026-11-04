import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireAdmin } from '@/lib/current-user'
import { MAX_PRICE } from '@/lib/bill'

// 設定品項（卡 × 稀有度）單價，可隨時修改；price 為 null 代表清除定價
// body: { items: [{ skuId: number, price: number | null }] }
export async function PUT(request: Request, { params }: { params: Promise<{ code: string }> }) {
    try {
        const auth = await requireAdmin()
        if ('error' in auth) return auth.error

        const { code } = await params
        const body = await request.json()
        if (!Array.isArray(body?.items) || body.items.length === 0) {
            return NextResponse.json({ success: false, error: '缺少 items' }, { status: 400 })
        }

        const items: { skuId: number; price: number | null }[] = []
        for (const item of body.items) {
            const skuId = Number(item?.skuId)
            const price = item?.price === null ? null : Number(item?.price)
            if (
                !Number.isInteger(skuId) ||
                (price !== null && (!Number.isInteger(price) || price < 0 || price > MAX_PRICE))
            ) {
                return NextResponse.json(
                    { success: false, error: `價格需為 0 ~ ${MAX_PRICE.toLocaleString()} 的整數` },
                    { status: 400 }
                )
            }
            items.push({ skuId, price })
        }

        const box = await prisma.box.findUnique({ where: { code } })
        if (!box) {
            return NextResponse.json({ success: false, error: '找不到此卡盒' }, { status: 404 })
        }
        // 定版後不能直接改價，要用「定版後改價」（會為已結帳的玩家記錄退款）
        if (box.pricesLockedAt) {
            return NextResponse.json(
                { success: false, error: '價格已定版，請解除定版或使用「定版後改價」' },
                { status: 409 }
            )
        }

        const skuIds = [...new Set(items.map((i) => i.skuId))]
        const skus = await prisma.cardSku.findMany({
            where: { id: { in: skuIds }, card: { boxId: box.id } },
            select: { id: true, referencePrice: true },
        })
        if (skus.length !== skuIds.length) {
            return NextResponse.json({ success: false, error: '包含不屬於此卡盒的品項' }, { status: 400 })
        }

        // 同價格的品項合併成一次 updateMany，品項很多時也只需要少數幾次查詢
        const now = new Date()
        const byPrice = new Map<number | null, number[]>()
        for (const { skuId, price } of items) byPrice.set(price, [...(byPrice.get(price) ?? []), skuId])

        const before = Object.fromEntries(skus.map((s) => [s.id, s.referencePrice]))
        await prisma.$transaction([
            ...[...byPrice].map(([price, ids]) =>
                prisma.cardSku.updateMany({
                    where: { id: { in: ids } },
                    data: { referencePrice: price, priceUpdatedAt: now },
                })
            ),
            prisma.auditLog.create({
                data: {
                    boxId: box.id,
                    actorUserId: auth.user.id,
                    actionType: 'SKU_PRICE_UPDATE',
                    beforeVal: before,
                    afterVal: Object.fromEntries(items.map((i) => [i.skuId, i.price])),
                },
            }),
        ])

        return NextResponse.json({ success: true, message: `已更新 ${items.length} 個品項的價格` })
    } catch (error: any) {
        return NextResponse.json({ success: false, error: error.message }, { status: 500 })
    }
}
