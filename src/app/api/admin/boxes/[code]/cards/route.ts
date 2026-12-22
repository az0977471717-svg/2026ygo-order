import { lockBoxCatalog } from '@/lib/core/box-lock'
import { blockIfBusy } from '@/lib/box/box-busy'
import { getCurrentShopId, shopBoxWhere } from '@/lib/core/shop'
import { NextResponse } from 'next/server'
import { prisma } from '@/lib/core/prisma'
import { requireAdmin } from '@/lib/core/current-user'
import { revalidateBox } from '@/lib/box/catalog'
import { parseCardInput, type CardInput } from '@/lib/box/card-input'
import { serverErrorMessage } from '@/lib/core/api-error'
import { addSaleItemsForSkus } from '@/lib/sale/sale'
import { SINGLE_VARIANT, isItemMode, nextAutoItemCode, normalizeItemVariants, summarizeRutenActivity } from '@/lib/box/category'

// 卡盒設定頁的卡片管理
// - GET：卡片清單，每個品項附上訂購過的張數（含已取消），有人訂過的品項不能移除
// - POST：新增一張卡  body: { cardNumber, name, nameZh?, imageUrl?, rarities? }

export async function GET(_request: Request, { params }: { params: Promise<{ code: string }> }) {
    try {
        const auth = await requireAdmin()
        if ('error' in auth) return auth.error

        const box = await prisma.box.findUnique({ where: await shopBoxWhere((await params).code), select: { id: true, mode: true } })
        if (!box) return NextResponse.json({ success: false, error: '找不到此項目' }, { status: 404 })
        const itemMode = isItemMode(box)

        const [cards, counts] = await Promise.all([
            prisma.card.findMany({
                where: { boxId: box.id },
                orderBy: { cardNumber: 'asc' },
                select: {
                    id: true,
                    cardNumber: true,
                    name: true,
                    nameZh: true,
                    imageUrl: true,
                    skus: {
                        orderBy: { id: 'asc' },
                        select: {
                            id: true,
                            rarity: true,
                            // 上過露天（導出張數或露天已賣）的品項不能刪；手上現貨顯示在周邊款式上
                            onHandQty: true,
                            rutenListedQty: true,
                            rutenSoldQty: true,
                            rutenExportedAt: true,
                            ...(itemMode
                                ? {
                                      saleItems: {
                                          where: { sale: { status: { not: 'ARCHIVED' } } },
                                          select: { pulledQty: true, rutenExportedAt: true },
                                      },
                                  }
                                : {}),
                        },
                    },
                },
            }),
            prisma.orderCardTicket.groupBy({
                by: ['skuId'],
                where: { sku: { card: { boxId: box.id } } },
                _count: { _all: true },
            }),
        ])
        const used = new Map(counts.map((c) => [c.skuId, c._count._all]))

        return NextResponse.json({
            success: true,
            cards: cards.map((c) => ({
                ...c,
                skus: c.skus.map((s) => {
                    const ticketCount = used.get(s.id) ?? 0
                    const act =
                        itemMode && 'saleItems' in s && Array.isArray(s.saleItems)
                            ? summarizeRutenActivity(s.saleItems)
                            : { activeQty: 0, activeExported: false, locked: false }
                    const stockLocked = s.rutenListedQty > 0 || s.rutenSoldQty > 0
                    return {
                        id: s.id,
                        rarity: s.rarity,
                        ticketCount,
                        rutenLocked: act.locked || stockLocked,
                        activeQty: act.activeQty + s.onHandQty,
                        activeExported: act.activeExported || s.rutenExportedAt !== null,
                        locked: ticketCount > 0 || act.locked || stockLocked,
                    }
                }),
            })),
        })
    } catch (error) {
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}

export async function POST(request: Request, { params }: { params: Promise<{ code: string }> }) {
    try {
        const auth = await requireAdmin()
        if ('error' in auth) return auth.error

        const { code } = await params
        const box = await prisma.box.findUnique({ where: await shopBoxWhere(code), select: { id: true, mode: true } })
        if (!box) return NextResponse.json({ success: false, error: '找不到此項目' }, { status: 404 })
        const blocked = await blockIfBusy(auth.user.shopId, box.id, request)
        if (blocked) return blocked

        const raw = await request.json().catch(() => ({}))
        const itemMode = isItemMode(box)
        // 周邊沒填編號：自動編號。這裡先算一個給格式檢查用，真正的編號在下面鎖住型錄後重算（兩台同時新增不會撞號）
        const autoNumber = itemMode && (typeof raw?.cardNumber !== 'string' || !raw.cardNumber.trim())
        if (itemMode) {
            if (autoNumber) {
                const existing = await prisma.card.findMany({ where: { boxId: box.id }, select: { cardNumber: true } })
                raw.cardNumber = nextAutoItemCode(existing.map((c) => c.cardNumber))
            }
            if (Array.isArray(raw?.variants)) {
                const rows = raw.variants.map((v: unknown) => ({
                    name: typeof (v as { name?: unknown })?.name === 'string' ? (v as { name: string }).name : '',
                }))
                const norm = normalizeItemVariants(rows)
                if ('error' in norm) return NextResponse.json({ success: false, error: norm.error }, { status: 400 })
                raw.rarities = norm.rows.map((r) => r.rarity)
            } else if (!Array.isArray(raw?.rarities) || raw.rarities.length === 0) {
                raw.rarities = [SINGLE_VARIANT]
            } else {
                const norm = normalizeItemVariants(
                    raw.rarities.map((r: unknown) => ({ name: typeof r === 'string' ? r : '' }))
                )
                if ('error' in norm) return NextResponse.json({ success: false, error: norm.error }, { status: 400 })
                raw.rarities = norm.rows.map((r) => r.rarity)
            }
        }
        const parsed = parseCardInput(raw, false, itemMode)
        if ('error' in parsed) return NextResponse.json({ success: false, error: parsed.error }, { status: 400 })
        const input = parsed.input as CardInput

        const exists = await prisma.card.findUnique({
            where: { boxId_cardNumber: { boxId: box.id, cardNumber: input.cardNumber } },
            select: { id: true },
        })
        if (exists && !autoNumber) {
            return NextResponse.json({ success: false, error: `${itemMode ? '編號' : '卡號'} ${input.cardNumber} 已經存在，請直接編輯` }, { status: 409 })
        }

        // 卡片和它的稀有度，以及這盒販售的販售品項，一起建立
        const card = await prisma.$transaction(async (tx) => {
            // 改型錄前先鎖卡盒和它的販售（與開賣、下單同一套順序：先卡盒再販售），避免並發時新品項漏建販售品項
            await lockBoxCatalog(tx, box.id)
            if (autoNumber) {
                const existing = await tx.card.findMany({ where: { boxId: box.id }, select: { cardNumber: true } })
                input.cardNumber = nextAutoItemCode(existing.map((c) => c.cardNumber))
            }
            const created = await tx.card.create({
                data: {
                    boxId: box.id,
                    cardNumber: input.cardNumber,
                    name: input.name,
                    nameZh: input.nameZh,
                    imageUrl: input.imageUrl,
                    skus: { create: input.rarities.map((rarity) => ({ rarity })) },
                },
                select: { id: true, skus: { select: { id: true } } },
            })
            await addSaleItemsForSkus(tx, box.id, created.skus.map((s) => s.id))
            return created
        })
        await prisma.auditLog.create({
            data: { shopId: await getCurrentShopId(), boxId: box.id, actorUserId: auth.user.id, actionType: 'CARD_CREATE', afterVal: { id: card.id, ...input } },
        })

        revalidateBox(code)
        return NextResponse.json({ success: true, cardId: card.id, message: `已新增 ${input.cardNumber} ${input.name}` })
    } catch (error) {
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}
