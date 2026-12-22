import { blockIfBusy } from '@/lib/box/box-busy'
import { getCurrentShopId } from '@/lib/core/shop'
import { NextResponse } from 'next/server'
import { prisma } from '@/lib/core/prisma'
import { requireAdmin } from '@/lib/core/current-user'
import { revalidateBox } from '@/lib/box/catalog'
import { parseCardInput } from '@/lib/box/card-input'
import { matchExistingRarities } from '@/lib/box/card-import'
import { BoxConflict, lockBoxCatalog } from '@/lib/core/box-lock'
import { deleteUnorderedCards } from '@/lib/box/card-delete'
import { serverErrorMessage } from '@/lib/core/api-error'
import { addSaleItemsForSkus } from '@/lib/sale/sale'
import { deleteImagesAfterResponse } from '@/lib/ruten/r2'
import { hasRutenActivity, isItemMode, normalizeItemVariants } from '@/lib/box/category'

// 編輯 / 刪除單張卡
// - PATCH：可改卡號、日文卡名、中文卡名、卡圖、稀有度（有傳的欄位才改）
//   稀有度：新增的建立品項；移除的品項若有人訂過（含已取消）就不能移除，保留號碼牌紀錄
//   同一種稀有度換了寫法（例：既有 SER，這次送 Secret）視為同一個品項，不會移除再新增
// - DELETE：只限所有品項都沒有人訂過的卡（規則與批次刪除共用 lib/box/card-delete）

// 只找得到這家店的卡
async function loadCard(idParam: string, shopId: string) {
    const id = Number(idParam)
    if (!Number.isInteger(id)) return null
    return prisma.card.findUnique({
        where: { id, box: { shopId } },
        select: {
            id: true,
            boxId: true,
            cardNumber: true,
            name: true,
            nameZh: true,
            imageUrl: true,
            box: { select: { code: true, mode: true } },
            skus: {
                select: {
                    id: true,
                    rarity: true,
                    rutenListedQty: true,
                    rutenSoldQty: true,
                    saleItems: {
                        where: { sale: { status: { not: 'ARCHIVED' } } },
                        select: { pulledQty: true, rutenExportedAt: true },
                    },
                    _count: { select: { tickets: true } },
                },
            },
        },
    })
}

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
    try {
        const auth = await requireAdmin()
        if ('error' in auth) return auth.error

        const card = await loadCard((await params).id, auth.user.shopId)
        if (!card) return NextResponse.json({ success: false, error: '找不到此卡' }, { status: 404 })
        const blocked = await blockIfBusy(auth.user.shopId, card.boxId, request)
        if (blocked) return blocked

        const itemMode = isItemMode(card.box)
        const rawBody = await request.json().catch(() => ({}))
        const hasVariantsBody = itemMode && rawBody?.variants !== undefined
        const parsed = parseCardInput(hasVariantsBody ? { ...rawBody, rarities: undefined } : rawBody, true, itemMode)
        if ('error' in parsed) return NextResponse.json({ success: false, error: parsed.error }, { status: 400 })
        const input = parsed.input

        if (input.cardNumber && input.cardNumber !== card.cardNumber) {
            const dup = await prisma.card.findUnique({
                where: { boxId_cardNumber: { boxId: card.boxId, cardNumber: input.cardNumber } },
                select: { id: true },
            })
            if (dup) return NextResponse.json({ success: false, error: `${itemMode ? '編號' : '卡號'} ${input.cardNumber} 已經存在` }, { status: 409 })
        }

        let toAdd: string[] = []
        let toRemove: typeof card.skus = []
        let toRename: { skuId: number; from: string; to: string }[] = []

        if (hasVariantsBody) {
            // 周邊新介面：依 skuId 原地改名、保留價格／數量／照片／導出紀錄；沒有 skuId 的新增；缺席的移除
            if (!Array.isArray(rawBody.variants)) {
                return NextResponse.json({ success: false, error: '款式格式錯誤' }, { status: 400 })
            }
            const rawRows: { skuId?: number; name: string }[] = []
            const seenIds = new Set<number>()
            const skuById = new Map(card.skus.map((s) => [s.id, s]))
            for (const v of rawBody.variants) {
                const name = typeof v?.name === 'string' ? v.name : ''
                if (v?.skuId !== undefined && v?.skuId !== null) {
                    const id = Number(v.skuId)
                    if (!Number.isInteger(id) || !skuById.has(id)) {
                        return NextResponse.json({ success: false, error: '有款式已不存在，請重新整理' }, { status: 409 })
                    }
                    if (seenIds.has(id)) {
                        return NextResponse.json({ success: false, error: '款式資料重複，請重新整理' }, { status: 400 })
                    }
                    seenIds.add(id)
                    rawRows.push({ skuId: id, name })
                } else {
                    rawRows.push({ name })
                }
            }
            const norm = normalizeItemVariants(rawRows)
            if ('error' in norm) return NextResponse.json({ success: false, error: norm.error }, { status: 400 })

            toRemove = card.skus.filter((s) => !seenIds.has(s.id))
            toRename = norm.rows
                .filter((r): r is { skuId: number; rarity: string } => r.skuId !== undefined)
                .map((r) => ({ skuId: r.skuId, from: skuById.get(r.skuId)!.rarity, to: r.rarity }))
                .filter((r) => r.from !== r.to)
            toAdd = norm.rows.filter((r) => r.skuId === undefined).map((r) => r.rarity)
        } else if (input.rarities) {
            if (itemMode) {
                const norm = normalizeItemVariants(input.rarities.map((name) => ({ name })))
                if ('error' in norm) return NextResponse.json({ success: false, error: norm.error }, { status: 400 })
                input.rarities = norm.rows.map((r) => r.rarity)
            }
            const rarities = matchExistingRarities(
                input.rarities,
                card.skus.map((s) => s.rarity)
            )
            const wanted = new Set(rarities)
            toAdd = rarities.filter((r) => !card.skus.some((s) => s.rarity === r))
            toRemove = card.skus.filter((s) => !wanted.has(s.rarity))
        }

        if (toRemove.length > 0) {
            const blockedByTickets = toRemove.filter((s) => s._count.tickets > 0)
            if (blockedByTickets.length > 0) {
                return NextResponse.json(
                    {
                        success: false,
                        error: `${blockedByTickets.map((s) => s.rarity).join('、')} 已經有人訂過，不能移除`,
                    },
                    { status: 409 }
                )
            }
            // 上過露天（導出張數或露天已賣大於 0）：露天上還有賣場或要留賣出紀錄（卡盒與周邊都一樣）
            const blockedByStock = toRemove.filter((s) => s.rutenListedQty > 0 || s.rutenSoldQty > 0)
            if (blockedByStock.length > 0) {
                return NextResponse.json(
                    {
                        success: false,
                        error: `${blockedByStock.map((s) => s.rarity).join('、')} 上過露天，不能移除。還掛在露天的請露天下架後到露天・庫存「清除導出標記」；露天已賣出的會保留紀錄。`,
                    },
                    { status: 409 }
                )
            }
            if (itemMode) {
                const blockedByRuten = toRemove.filter((s) => hasRutenActivity(s.saleItems))
                if (blockedByRuten.length > 0) {
                    const hasExported = blockedByRuten.some((s) => s.saleItems.some((i) => i.rutenExportedAt !== null))
                    const names = blockedByRuten.map((s) => s.rarity).join('、')
                    return NextResponse.json(
                        {
                            success: false,
                            error: hasExported
                                ? `${names} 已經導出過露天，不能移除。導出後其實沒有上傳到露天的話，到露天・庫存「清除導出標記」。`
                                : `${names} 目前有設定上架數量，不能移除；若尚未上架，可先到露天導出頁將數量調為 0。`,
                        },
                        { status: 409 }
                    )
                }
            }
        }

        const removedImages = await prisma.$transaction(async (tx) => {
            // 改型錄前先鎖卡盒和它的販售（與開賣、下單同一套順序：先卡盒再販售），避免並發時新品項漏建販售品項
            await lockBoxCatalog(tx, card.boxId)
            let images: (string | null)[] = []
            await tx.card.update({
                where: { id: card.id },
                data: {
                    ...(input.cardNumber !== undefined && { cardNumber: input.cardNumber }),
                    ...(input.name !== undefined && { name: input.name }),
                    ...(input.nameZh !== undefined && { nameZh: input.nameZh }),
                    ...(input.imageUrl !== undefined && { imageUrl: input.imageUrl }),
                },
            })
            if (toRemove.length > 0) {
                // 移除的稀有度 / 款式的露天照片：在交易中讀，才不會漏掉剛上傳的照片
                const removeIds = toRemove.map((s) => s.id)
                images = (await tx.cardSku.findMany({ where: { id: { in: removeIds } }, select: { rutenImageUrl: true } })).map(
                    (s) => s.rutenImageUrl
                )
                // 交易中再確認一次沒有人訂（周邊另確認進行中上架沒有數量與導出紀錄），避免檢查後剛好變動；販售品項先刪（外鍵順序）
                if ((await tx.cardSku.count({ where: { id: { in: removeIds }, tickets: { some: {} } } })) > 0) {
                    throw new BoxConflict('有品項剛剛被訂購，請重新整理', 409)
                }
                if ((await tx.cardSku.count({ where: { id: { in: removeIds }, OR: [{ rutenListedQty: { gt: 0 } }, { rutenSoldQty: { gt: 0 } }] } })) > 0) {
                    throw new BoxConflict('有品項剛剛導出或記了露天賣出，請重新整理', 409)
                }
                if (
                    itemMode &&
                    (await tx.saleItem.count({
                        where: {
                            skuId: { in: removeIds },
                            sale: { status: { not: 'ARCHIVED' } },
                            OR: [{ rutenExportedAt: { not: null } }, { pulledQty: { gt: 0 } }],
                        },
                    })) > 0
                ) {
                    throw new BoxConflict('有款式已經在露天上架或剛剛設定了數量，不能移除；請重新整理。', 409)
                }
                await tx.saleItem.deleteMany({ where: { skuId: { in: removeIds } } })
                const removed = await tx.cardSku.deleteMany({
                    where: { id: { in: toRemove.map((s) => s.id) }, tickets: { none: {} } },
                })
                if (removed.count !== toRemove.length) throw new BoxConflict('有品項剛剛被訂購，請重新整理', 409)
            }
            if (toRename.length > 0) {
                // 先暫改為不重複暫存名再改成目標名，避免同時交換名稱（例如 黑↔白）撞 (card_id, rarity) 唯一約束
                const stamp = Date.now()
                for (const r of toRename) {
                    await tx.cardSku.update({ where: { id: r.skuId }, data: { rarity: `__r_${r.skuId}_${stamp}__` } })
                }
                for (const r of toRename) {
                    await tx.cardSku.update({ where: { id: r.skuId }, data: { rarity: r.to } })
                }
            }
            if (toAdd.length > 0) {
                const created = await tx.cardSku.createManyAndReturn({
                    data: toAdd.map((rarity) => ({ cardId: card.id, rarity })),
                    select: { id: true },
                })
                // 新的稀有度 / 款式也要出現在這盒的販售裡（價格、開出張數之後再填）
                await addSaleItemsForSkus(tx, card.boxId, created.map((c) => c.id))
            }
            await tx.auditLog.create({
                data: {
                    shopId: await getCurrentShopId(),
                    boxId: card.boxId,
                    actorUserId: auth.user.id,
                    actionType: 'CARD_UPDATE',
                    beforeVal: {
                        cardNumber: card.cardNumber,
                        name: card.name,
                        nameZh: card.nameZh,
                        imageUrl: card.imageUrl,
                        rarities: card.skus.map((s) => s.rarity),
                    },
                    afterVal: { ...input, renamed: toRename, added: toAdd, removed: toRemove.map((s) => s.rarity) },
                },
            })
            // 卡圖換成別的網址或清空：舊的若是 R2 上傳的卡圖要清掉（外部網址會略過）
            if (input.imageUrl !== undefined && input.imageUrl !== card.imageUrl) images.push(card.imageUrl)
            return images
        })

        // 移除的稀有度的露天照片、換掉的卡圖（交易成功後才清）
        deleteImagesAfterResponse(removedImages, card.boxId)
        revalidateBox(card.box.code)
        return NextResponse.json({ success: true })
    } catch (error) {
        if (error instanceof BoxConflict) {
            return NextResponse.json({ success: false, error: error.message }, { status: error.status })
        }
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}

export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
    try {
        const auth = await requireAdmin()
        if ('error' in auth) return auth.error

        const card = await loadCard((await params).id, auth.user.shopId)
        if (!card) return NextResponse.json({ success: false, error: '找不到此項目' }, { status: 404 })
        const blocked = await blockIfBusy(auth.user.shopId, card.boxId, request)
        if (blocked) return blocked

        const imageUrls = await prisma.$transaction(async (tx) => {
            const result = await deleteUnorderedCards(tx, card.boxId, [card.id])
            const skipped = result.skipped[0]
            if (skipped) {
                if (skipped.rutenLocked) {
                    throw new BoxConflict(
                        '這個商品上過露天，不能刪除。如果其實沒有上傳到露天，到露天・庫存「清除導出標記」；露天已賣出的會保留紀錄。'
                    )
                }
                throw new BoxConflict(`這張卡已經有 ${skipped.orderedCount} 張訂購紀錄，不能刪除`)
            }
            const deleted = result.deleted[0]
            if (!deleted) throw new BoxConflict('找不到此卡，請重新整理', 409)
            await tx.auditLog.create({
                data: { shopId: await getCurrentShopId(), boxId: card.boxId, actorUserId: auth.user.id, actionType: 'CARD_DELETE', beforeVal: deleted },
            })
            return result.imageUrls
        })
        deleteImagesAfterResponse(imageUrls, card.boxId)

        revalidateBox(card.box.code)
        return NextResponse.json({ success: true, message: `已刪除 ${card.cardNumber} ${card.name}` })
    } catch (error) {
        if (error instanceof BoxConflict) {
            return NextResponse.json({ success: false, error: error.message }, { status: error.status })
        }
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}
