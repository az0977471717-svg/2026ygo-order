import { blockIfBusy } from '@/lib/box/box-busy'
import { getCurrentShopId, shopBoxWhere } from '@/lib/core/shop'
import { NextResponse } from 'next/server'
import { prisma } from '@/lib/core/prisma'
import { requireAdmin } from '@/lib/core/current-user'
import { revalidateBox } from '@/lib/box/catalog'
import { BoxConflict, lockBoxCatalog } from '@/lib/core/box-lock'
import { serverErrorMessage } from '@/lib/core/api-error'
import { MAX_NAME } from '@/lib/box/card-input'
import { lookupZhNames } from '@/lib/box/zh-names'
import { hasWikiImport } from '@/lib/box/category'

// 補參考卡圖發現「卡號與卡名不符」時，管理員選擇套用 Yugipedia 上這個卡號的日文卡名
// body: { changes: [{ cardId, from, to }] }（from：卡表目前的日文卡名，to：Yugipedia 的日文卡名）
// - 只改這一盒、卡名仍是 from 的卡（期間被改過就略過）
// - 有人訂過（含已取消）的卡不改：改卡名等於把群友訂的卡換成另一張，請手動處理
// - 中文卡名屬於原本那張錯的卡：用新的日文卡名向百鴿重新查，查不到就清空（顯示日文名，之後可手動補）
// - 稀有度不動（Yugipedia 的稀有度寫法不同，無法自動對應），由管理員自行確認
// - 一筆操作紀錄（CARD_NAME_FROM_YUGIPEDIA）；之後由瀏覽器重新補參考卡圖
// 只有管理員能用

const MAX_CHANGES = 500

type Change = { cardId: number; from: string; to: string }

export async function POST(request: Request, { params }: { params: Promise<{ code: string }> }) {
    try {
        const auth = await requireAdmin()
        if ('error' in auth) return auth.error

        const body = await request.json().catch(() => ({}))
        const raw: unknown[] = Array.isArray(body?.changes) ? body.changes : []
        const changes: Change[] = raw
            .map((c) => c as Record<string, unknown>)
            .map((c) => ({ cardId: Number(c?.cardId), from: typeof c?.from === 'string' ? c.from : '', to: typeof c?.to === 'string' ? c.to.trim() : '' }))
            .filter((c) => Number.isInteger(c.cardId) && c.from && c.to && c.to.length <= MAX_NAME)
        if (changes.length === 0) return NextResponse.json({ success: false, error: '沒有要套用的卡名' }, { status: 400 })
        if (changes.length > MAX_CHANGES) return NextResponse.json({ success: false, error: `一次最多 ${MAX_CHANGES} 張` }, { status: 400 })

        const { code } = await params
        const box = await prisma.box.findUnique({ where: await shopBoxWhere(code), select: { id: true, mode: true, category: true } })
        if (!box) return NextResponse.json({ success: false, error: '找不到此卡盒' }, { status: 404 })
        if (!hasWikiImport(box)) return NextResponse.json({ success: false, error: '周邊不支援套用 Yugipedia 卡名' }, { status: 400 })
        const blocked = await blockIfBusy(auth.user.shopId, box.id, request)
        if (blocked) return blocked

        // 交易外先查中文卡名（外部網站，不佔住卡盒鎖）
        const zh = await lookupZhNames(changes.map((c) => c.to))

        const result = await prisma.$transaction(async (tx) => {
            if (!(await lockBoxCatalog(tx, box.id))) throw new BoxConflict('找不到此卡盒')
            const cards = await tx.card.findMany({
                where: { boxId: box.id, id: { in: changes.map((c) => c.cardId) } },
                select: { id: true, cardNumber: true, name: true, nameZh: true, skus: { select: { _count: { select: { tickets: true } } } } },
            })
            const byId = new Map(cards.map((c) => [c.id, c]))
            const updated: { cardId: number; cardNumber: string; name: string; nameZh: string | null; before: { name: string; nameZh: string | null } }[] = []
            const skipped: { cardNumber: string; reason: string }[] = []
            for (const ch of changes) {
                const card = byId.get(ch.cardId)
                if (!card) continue
                if (card.name !== ch.from) skipped.push({ cardNumber: card.cardNumber, reason: '卡名剛被改過，請重新整理' })
                else if (card.skus.some((s) => s._count.tickets > 0)) skipped.push({ cardNumber: card.cardNumber, reason: '已經有人訂，請手動處理' })
                else {
                    const nameZh = zh.names.get(ch.to) ?? null
                    await tx.card.update({ where: { id: card.id }, data: { name: ch.to, nameZh } })
                    updated.push({ cardId: card.id, cardNumber: card.cardNumber, name: ch.to, nameZh, before: { name: card.name, nameZh: card.nameZh } })
                }
            }
            if (updated.length > 0) {
                await tx.auditLog.create({
                    data: {
                        shopId: await getCurrentShopId(),
                        boxId: box.id,
                        actorUserId: auth.user.id,
                        actionType: 'CARD_NAME_FROM_YUGIPEDIA',
                        beforeVal: { cards: updated.map((u) => ({ cardNumber: u.cardNumber, ...u.before })) },
                        afterVal: { cards: updated.map((u) => ({ cardNumber: u.cardNumber, name: u.name, nameZh: u.nameZh })) },
                    },
                })
            }
            return { updated: updated.map((u) => ({ cardId: u.cardId, cardNumber: u.cardNumber, name: u.name, nameZh: u.nameZh })), skipped }
        })
        if (result.updated.length > 0) revalidateBox(code)

        return NextResponse.json({
            success: true,
            ...result,
            noZh: result.updated.filter((u) => !u.nameZh).map((u) => u.cardNumber),
            zhFailed: zh.failed,
        })
    } catch (error) {
        if (error instanceof BoxConflict) {
            return NextResponse.json({ success: false, error: error.message }, { status: error.status })
        }
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}
