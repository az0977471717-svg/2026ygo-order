import { blockIfBusy } from '@/lib/box/box-busy'
import { getCurrentShopId, shopBoxWhere } from '@/lib/core/shop'
import { NextResponse } from 'next/server'
import { prisma } from '@/lib/core/prisma'
import { requireAdmin } from '@/lib/core/current-user'
import { revalidateBox } from '@/lib/box/catalog'
import { BoxConflict, lockBoxCatalog } from '@/lib/core/box-lock'
import { serverErrorMessage } from '@/lib/core/api-error'
import { deleteImagesAfterResponse } from '@/lib/ruten/r2'
import { planRarityDelete } from '@/lib/box/rarity-rename'
import { loadRarityCards, parseCardIds } from '@/lib/box/rarity-cards'
import { deleteUnorderedCards } from '@/lib/box/card-delete'
import { isItemMode } from '@/lib/box/category'

// 批次刪除稀有度（例：wiki 把部分卡寫成 N，實際沒有 N）：只處理卡片管理勾選的卡，規則在 lib/box/rarity-rename 的 planRarityDelete
// body: { rarity, cardIds, confirm?: false } → 預覽：{ plan: { removeSku, deleteCard, blocked } }，不寫入
// body: { rarity, cardIds, confirm: true, skuIds, deleteCardIds } → 執行：
//   - 只做預覽時列出、管理員確認過的（skuIds：只刪稀有度；deleteCardIds：整張刪卡），而且交易中仍沒人訂；其餘略過
//   - 一筆操作紀錄（RARITY_DELETE），刪掉的露天照片、卡圖在交易成功後清掉
// 只有管理員能用；周邊不適用（周邊的款式在單張編輯裡改）

const idSet = (raw: unknown) => new Set<number>(Array.isArray(raw) ? raw.map(Number).filter((n) => Number.isInteger(n)) : [])

export async function POST(request: Request, { params }: { params: Promise<{ code: string }> }) {
    try {
        const auth = await requireAdmin()
        if ('error' in auth) return auth.error

        const body = await request.json().catch(() => ({}))
        const rarity = typeof body?.rarity === 'string' ? body.rarity : ''
        if (!rarity) return NextResponse.json({ success: false, error: '請選擇要刪除的稀有度' }, { status: 400 })
        const cardIds = parseCardIds(body?.cardIds)
        if ('error' in cardIds) return NextResponse.json({ success: false, error: cardIds.error }, { status: 400 })

        const { code } = await params
        const box = await prisma.box.findUnique({ where: await shopBoxWhere(code), select: { id: true, mode: true } })
        if (!box) return NextResponse.json({ success: false, error: '找不到此卡盒' }, { status: 404 })
        if (isItemMode(box)) return NextResponse.json({ success: false, error: '周邊不支援批次刪除稀有度' }, { status: 400 })
        const blocked = await blockIfBusy(auth.user.shopId, box.id, request)
        if (blocked) return blocked

        if (body?.confirm !== true) {
            return NextResponse.json({ success: true, plan: planRarityDelete(await loadRarityCards(prisma, box.id, cardIds.ids), rarity) })
        }

        const approvedSkus = idSet(body?.skuIds)
        const approvedCards = idSet(body?.deleteCardIds)
        const result = await prisma.$transaction(async (tx) => {
            // 型錄操作：鎖住卡盒和它所有的販售
            if (!(await lockBoxCatalog(tx, box.id))) throw new BoxConflict('找不到此卡盒')
            const plan = planRarityDelete(await loadRarityCards(tx, box.id, cardIds.ids), rarity)
            // 預覽後才變動的（例如剛被訂、卡上剛加了別的稀有度）不做，當成略過
            const removeSku = plan.removeSku.filter((r) => approvedSkus.has(r.skuId))
            const deleteCard = plan.deleteCard.filter((d) => approvedCards.has(d.cardId))
            const skipped = [
                ...plan.blocked.map((b) => b.cardNumber),
                ...plan.removeSku.filter((r) => !approvedSkus.has(r.skuId)).map((r) => r.cardNumber),
                ...plan.deleteCard.filter((d) => !approvedCards.has(d.cardId)).map((d) => d.cardNumber),
            ]

            const images: string[] = []
            if (removeSku.length > 0) {
                const ids = removeSku.map((r) => r.skuId)
                for (const s of await tx.saleItem.findMany({ where: { skuId: { in: ids } }, select: { rutenImageUrl: true } })) {
                    if (s.rutenImageUrl) images.push(s.rutenImageUrl)
                }
                // 販售品項先刪（外鍵順序）；交易中再確認沒人訂
                await tx.saleItem.deleteMany({ where: { skuId: { in: ids } } })
                const removed = await tx.cardSku.deleteMany({ where: { id: { in: ids }, tickets: { none: {} } } })
                if (removed.count !== ids.length) throw new BoxConflict('有稀有度剛剛被訂購，請重新整理後再試')
            }
            let deletedCards: string[] = []
            if (deleteCard.length > 0) {
                const r = await deleteUnorderedCards(tx, box.id, deleteCard.map((d) => d.cardId))
                if (r.skipped.length > 0) throw new BoxConflict('有卡剛剛被訂購，請重新整理後再試')
                images.push(...r.imageUrls)
                deletedCards = r.deleted.map((c) => c.cardNumber)
            }
            if (removeSku.length > 0 || deletedCards.length > 0) {
                await tx.auditLog.create({
                    data: {
                        shopId: await getCurrentShopId(),
                        boxId: box.id,
                        actorUserId: auth.user.id,
                        actionType: 'RARITY_DELETE',
                        beforeVal: { rarity },
                        afterVal: { removed: removeSku.map((r) => r.cardNumber), deletedCards, skipped },
                    },
                })
            }
            return { removed: removeSku.length, deletedCards: deletedCards.length, skipped, images }
        })
        deleteImagesAfterResponse(result.images, box.id)
        if (result.removed > 0 || result.deletedCards > 0) revalidateBox(code)

        const lines: string[] = []
        if (result.removed > 0) lines.push(`已刪除 ${result.removed} 張卡的「${rarity}」。`)
        if (result.deletedCards > 0) lines.push(`已刪除 ${result.deletedCards} 張只有「${rarity}」的卡。`)
        if (lines.length === 0) lines.push('沒有刪除任何稀有度。')
        if (result.skipped.length > 0) {
            lines.push(`略過 ${result.skipped.length} 張：${result.skipped.slice(0, 20).join('、')}${result.skipped.length > 20 ? '…' : ''}`)
        }
        return NextResponse.json({ success: true, ...result, images: undefined, message: lines.join('\n') })
    } catch (error) {
        if (error instanceof BoxConflict) {
            return NextResponse.json({ success: false, error: error.message }, { status: error.status })
        }
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}
