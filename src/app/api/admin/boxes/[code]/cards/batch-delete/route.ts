import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireAdmin } from '@/lib/current-user'
import { revalidateBox } from '@/lib/catalog'
import { BoxConflict, lockBox } from '@/lib/box-lock'

// 批次刪除卡片（例如匯錯卡表）  body: { cardIds: number[] }
// - 只刪除這個卡盒裡、所有稀有度都沒有訂購紀錄（含已取消）的卡；有訂購紀錄的略過並回報
// - 先鎖住卡盒，與下單依序執行，避免檢查後剛好有人訂了要刪的卡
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
        const box = await prisma.box.findUnique({ where: { code }, select: { id: true } })
        if (!box) return NextResponse.json({ success: false, error: '找不到此卡盒' }, { status: 404 })

        const result = await prisma.$transaction(async (tx) => {
            if (!(await lockBox(tx, box.id))) throw new BoxConflict('找不到此卡盒')

            const cards = await tx.card.findMany({
                where: { id: { in: cardIds }, boxId: box.id },
                select: {
                    id: true,
                    cardNumber: true,
                    name: true,
                    nameZh: true,
                    skus: { select: { rarity: true, _count: { select: { tickets: true } } } },
                },
            })
            const deletable = cards.filter((c) => c.skus.every((s) => s._count.tickets === 0))
            const skipped = cards.filter((c) => !deletable.includes(c))
            if (deletable.length === 0) return { deleted: 0, skipped: skipped.map((c) => c.cardNumber) }

            const ids = deletable.map((c) => c.id)
            await tx.cardSku.deleteMany({ where: { cardId: { in: ids } } })
            await tx.card.deleteMany({ where: { id: { in: ids } } })
            await tx.auditLog.create({
                data: {
                    boxId: box.id,
                    actorUserId: auth.user.id,
                    actionType: 'CARD_BATCH_DELETE',
                    beforeVal: {
                        cards: deletable.map((c) => ({
                            cardNumber: c.cardNumber,
                            name: c.name,
                            nameZh: c.nameZh,
                            rarities: c.skus.map((s) => s.rarity),
                        })),
                    },
                },
            })
            return { deleted: deletable.length, skipped: skipped.map((c) => c.cardNumber) }
        })

        if (result.deleted > 0) revalidateBox(code)
        const skippedText =
            result.skipped.length > 0
                ? `\n略過 ${result.skipped.length} 張有訂購紀錄的卡：${result.skipped.slice(0, 20).join('、')}${result.skipped.length > 20 ? '…' : ''}`
                : ''
        return NextResponse.json({
            success: true,
            deleted: result.deleted,
            skipped: result.skipped,
            message: `已刪除 ${result.deleted} 張卡。${skippedText}`,
        })
    } catch (error: any) {
        if (error instanceof BoxConflict) {
            return NextResponse.json({ success: false, error: error.message }, { status: error.status })
        }
        return NextResponse.json({ success: false, error: error.message }, { status: 500 })
    }
}
