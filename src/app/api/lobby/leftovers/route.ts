import { NextResponse } from 'next/server'
import { prisma } from '@/lib/core/prisma'
import { getCurrentShopId } from '@/lib/core/shop'
import { getBoxPhase } from '@/lib/box/box-status'
import { rarityRank } from '@/lib/box/rarity'
import { getLeftovers } from '@/lib/order/leftover'
import { serverErrorMessage } from '@/lib/core/api-error'

// 大廳「剩卡加購」卡盒的剩餘張數（即時，不快取：每次有人買剩卡都會變）
// 回傳 { [卡盒代號]: { total, byRarity: [稀有度, 張數][] } }；稀有度依卡表順序（卡號、品項）第一次出現的順序
// 只算群友現在買得到的：剩卡加購期間、群內沒停售；定版後還沒定價的剩卡不能買，不算進去（跟卡盒頁一致）
// 卡盒頁本來就公開剩餘張數（/api/box/[code]），這裡不需要登入
export async function GET() {
    try {
        const sales = await prisma.sale.findMany({
            where: { box: { shopId: await getCurrentShopId() }, kind: 'PREORDER', status: 'ALLOCATING', allocatedAt: { not: null }, leftoverClosedAt: null },
            select: { id: true, status: true, openAt: true, closeAt: true, allocatedAt: true, leftoverClosedAt: true, pricesLockedAt: true, box: { select: { code: true } } },
        })
        const result: Record<string, { total: number; byRarity: [string, number][] }> = {}
        await Promise.all(
            sales
                .filter((s) => getBoxPhase(s) === 'LEFTOVER')
                .map(async (s) => {
                    const leftovers = await getLeftovers(prisma, s.id)
                    const skuIds = [...leftovers].filter(([, n]) => n > 0).map(([id]) => id)
                    if (skuIds.length === 0) {
                        result[s.box.code] = { total: 0, byRarity: [] }
                        return
                    }
                    const items = await prisma.saleItem.findMany({
                        where: { saleId: s.id, skuId: { in: skuIds }, ...(s.pricesLockedAt ? { referencePrice: { not: null } } : {}) },
                        select: { skuId: true, sku: { select: { rarity: true, card: { select: { cardNumber: true } } } } },
                    })
                    items.sort((a, b) => a.sku.card.cardNumber.localeCompare(b.sku.card.cardNumber) || a.skuId - b.skuId)
                    const byRarity = new Map<string, number>()
                    let total = 0
                    for (const i of items) {
                        const n = leftovers.get(i.skuId) ?? 0
                        total += n
                        byRarity.set(i.sku.rarity, (byRarity.get(i.sku.rarity) ?? 0) + n)
                    }
                    result[s.box.code] = {
                        total,
                        byRarity: [...byRarity].sort((a, b) => rarityRank(a[0]) - rarityRank(b[0])),
                    }
                })
        )
        return NextResponse.json({ success: true, leftovers: result })
    } catch (error: unknown) {
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}
