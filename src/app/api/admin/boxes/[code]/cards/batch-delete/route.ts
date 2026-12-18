import { blockIfBusy } from '@/lib/box/box-busy'
import { getCurrentShopId, shopBoxWhere } from '@/lib/core/shop'
import { NextResponse } from 'next/server'
import { prisma } from '@/lib/core/prisma'
import { requireAdmin } from '@/lib/core/current-user'
import { revalidateBox } from '@/lib/box/catalog'
import { BoxConflict } from '@/lib/core/box-lock'
import { deleteUnorderedCards } from '@/lib/box/card-delete'
import { serverErrorMessage } from '@/lib/core/api-error'
import { deleteImagesAfterResponse } from '@/lib/ruten/r2'

// 批次刪除卡片（例如匯錯卡表）  body: { cardIds: number[] }
// - 只刪除這個卡盒裡、所有稀有度都沒有訂購紀錄（含已取消）的卡；有訂購紀錄的略過並回報（規則在 lib/box/card-delete）
// - 一筆操作紀錄列出刪除的卡號、卡名與稀有度

const MAX_IDS = 2000

export async function POST(request: Request, { params }: { params: Promise<{ code: string }> }) {
    try {
        const auth = await requireAdmin()
        if ('error' in auth) return auth.error

        const body = await request.json().catch(() => ({}))
        const cardIds: number[] = Array.isArray(body?.cardIds)
            ? [...new Set<number>(body.cardIds.map(Number).filter((n: number) => Number.isInteger(n)))]
            : []
        if (cardIds.length === 0) {
            return NextResponse.json({ success: false, error: '請選擇要刪除的卡' }, { status: 400 })
        }
        if (cardIds.length > MAX_IDS) {
            return NextResponse.json({ success: false, error: `一次最多刪除 ${MAX_IDS} 張` }, { status: 400 })
        }

        const { code } = await params
        const box = await prisma.box.findUnique({ where: await shopBoxWhere(code), select: { id: true } })
        if (!box) return NextResponse.json({ success: false, error: '找不到此卡盒' }, { status: 404 })
        const blocked = await blockIfBusy(auth.user.shopId, box.id, request)
        if (blocked) return blocked

        const result = await prisma.$transaction(async (tx) => {
            const result = await deleteUnorderedCards(tx, box.id, cardIds)
            if (!result.boxFound) throw new BoxConflict('找不到此卡盒')
            if (result.deleted.length > 0) {
                await tx.auditLog.create({
                    data: {
                        shopId: await getCurrentShopId(),
                        boxId: box.id,
                        actorUserId: auth.user.id,
                        actionType: 'CARD_BATCH_DELETE',
                        beforeVal: {
                            cards: result.deleted.map(({ cardNumber, name, nameZh, rarities }) => ({ cardNumber, name, nameZh, rarities })),
                        },
                    },
                })
            }
            return {
                itemMode: result.itemMode,
                deleted: result.deleted.length,
                skipped: result.skipped.map((c) => c.cardNumber),
                imageUrls: result.imageUrls,
            }
        })
        deleteImagesAfterResponse(result.imageUrls)

        if (result.deleted > 0) revalidateBox(code)
        const skippedText =
            result.skipped.length > 0
                ? `\n略過 ${result.skipped.length} ${result.itemMode ? '項已有上架數量或曾導出露天的商品' : '張有訂購紀錄的卡'}：${result.skipped.slice(0, 20).join('、')}${result.skipped.length > 20 ? '…' : ''}`
                : ''
        return NextResponse.json({
            success: true,
            deleted: result.deleted,
            skipped: result.skipped,
            message: `已刪除 ${result.deleted} ${result.itemMode ? '項商品' : '張卡'}。${skippedText}`,
        })
    } catch (error: any) {
        if (error instanceof BoxConflict) {
            return NextResponse.json({ success: false, error: error.message }, { status: error.status })
        }
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}
