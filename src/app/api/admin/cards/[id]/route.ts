import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireAdmin } from '@/lib/current-user'
import { revalidateBox } from '@/lib/catalog'
import { parseCardInput } from '@/lib/card-input'

// 編輯 / 刪除單張卡
// - PATCH：可改卡號、日文卡名、中文卡名、卡圖、稀有度（有傳的欄位才改）
//   稀有度：新增的建立品項；移除的品項若有人訂過（含已取消）就不能移除，保留號碼牌紀錄
// - DELETE：只限所有品項都沒有人訂過的卡

async function loadCard(idParam: string) {
    const id = Number(idParam)
    if (!Number.isInteger(id)) return null
    return prisma.card.findUnique({
        where: { id },
        select: {
            id: true,
            boxId: true,
            cardNumber: true,
            name: true,
            nameZh: true,
            imageUrl: true,
            box: { select: { code: true } },
            skus: { select: { id: true, rarity: true, _count: { select: { tickets: true } } } },
        },
    })
}

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
    try {
        const auth = await requireAdmin()
        if ('error' in auth) return auth.error

        const card = await loadCard((await params).id)
        if (!card) return NextResponse.json({ success: false, error: '找不到此卡' }, { status: 404 })

        const parsed = parseCardInput(await request.json().catch(() => ({})), true)
        if ('error' in parsed) return NextResponse.json({ success: false, error: parsed.error }, { status: 400 })
        const input = parsed.input

        if (input.cardNumber && input.cardNumber !== card.cardNumber) {
            const dup = await prisma.card.findUnique({
                where: { boxId_cardNumber: { boxId: card.boxId, cardNumber: input.cardNumber } },
                select: { id: true },
            })
            if (dup) return NextResponse.json({ success: false, error: `卡號 ${input.cardNumber} 已經存在` }, { status: 409 })
        }

        let toAdd: string[] = []
        let toRemove: typeof card.skus = []
        if (input.rarities) {
            const wanted = new Set(input.rarities)
            toAdd = input.rarities.filter((r) => !card.skus.some((s) => s.rarity === r))
            toRemove = card.skus.filter((s) => !wanted.has(s.rarity))
            const blocked = toRemove.filter((s) => s._count.tickets > 0)
            if (blocked.length > 0) {
                return NextResponse.json(
                    {
                        success: false,
                        error: `${blocked.map((s) => s.rarity).join('、')} 已經有人訂過，不能移除`,
                    },
                    { status: 409 }
                )
            }
        }

        await prisma.$transaction(async (tx) => {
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
                // 交易中再確認一次沒有人訂，避免檢查後剛好有人下單
                const removed = await tx.cardSku.deleteMany({
                    where: { id: { in: toRemove.map((s) => s.id) }, tickets: { none: {} } },
                })
                if (removed.count !== toRemove.length) throw new Error('有稀有度剛剛被訂購，請重新整理')
            }
            if (toAdd.length > 0) {
                await tx.cardSku.createMany({ data: toAdd.map((rarity) => ({ cardId: card.id, rarity })) })
            }
            await tx.auditLog.create({
                data: {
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
                    afterVal: { ...input, added: toAdd, removed: toRemove.map((s) => s.rarity) },
                },
            })
        })

        revalidateBox(card.box.code)
        return NextResponse.json({ success: true })
    } catch (error: any) {
        return NextResponse.json({ success: false, error: error.message }, { status: 500 })
    }
}

export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
    try {
        const auth = await requireAdmin()
        if ('error' in auth) return auth.error

        const card = await loadCard((await params).id)
        if (!card) return NextResponse.json({ success: false, error: '找不到此卡' }, { status: 404 })

        const ordered = card.skus.reduce((sum, s) => sum + s._count.tickets, 0)
        if (ordered > 0) {
            return NextResponse.json(
                { success: false, error: `這張卡已經有 ${ordered} 張訂購紀錄，不能刪除` },
                { status: 409 }
            )
        }

        await prisma.$transaction(async (tx) => {
            const skus = await tx.cardSku.deleteMany({ where: { cardId: card.id, tickets: { none: {} } } })
            if (skus.count !== card.skus.length) throw new Error('這張卡剛剛被訂購，請重新整理')
            await tx.card.delete({ where: { id: card.id } })
            await tx.auditLog.create({
                data: {
                    boxId: card.boxId,
                    actorUserId: auth.user.id,
                    actionType: 'CARD_DELETE',
                    beforeVal: {
                        cardNumber: card.cardNumber,
                        name: card.name,
                        nameZh: card.nameZh,
                        imageUrl: card.imageUrl,
                        rarities: card.skus.map((s) => s.rarity),
                    },
                },
            })
        })

        revalidateBox(card.box.code)
        return NextResponse.json({ success: true, message: `已刪除 ${card.cardNumber} ${card.name}` })
    } catch (error: any) {
        return NextResponse.json({ success: false, error: error.message }, { status: 500 })
    }
}
