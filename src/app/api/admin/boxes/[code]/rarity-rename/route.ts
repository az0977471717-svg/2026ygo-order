import { blockIfBusy } from '@/lib/box/box-busy'
import { getCurrentShopId, shopBoxWhere } from '@/lib/core/shop'
import { NextResponse } from 'next/server'
import { prisma } from '@/lib/core/prisma'
import { requireAdmin } from '@/lib/core/current-user'
import { revalidateBox } from '@/lib/box/catalog'
import { BoxConflict, lockBoxCatalog } from '@/lib/core/box-lock'
import { serverErrorMessage } from '@/lib/core/api-error'
import { deleteImagesAfterResponse } from '@/lib/ruten/r2'
import { parseRarityName, planRarityRename, type RenameCard } from '@/lib/box/rarity-rename'
import { isItemMode } from '@/lib/box/category'

// 批次改稀有度名稱（例：整盒的 SE 改成 SER），規則在 lib/box/rarity-rename
// body: { from, to, confirm?: false } → 預覽：{ plan: { rename, merge, blocked } }，不寫入
// body: { from, to, confirm: true, mergeSkuIds } → 執行：
//   - 改名的品項照改（有人訂的也改，訂單跟著顯示新名稱）
//   - 只刪除預覽時列出、管理員確認過的重複品項（mergeSkuIds），而且交易中仍沒人訂；其餘的重複略過
//   - 一筆操作紀錄（RARITY_RENAME），刪掉的品項的露天照片在交易成功後清掉
// 只有管理員能用

// 價格、開出張數、露天資料在販售品項上（目前一盒一次販售）：取有值的那一筆，給確認視窗列出會一起刪掉的設定
async function loadCards(tx: Pick<typeof prisma, 'card'>, boxId: number): Promise<RenameCard[]> {
    const cards = await tx.card.findMany({
        where: { boxId },
        orderBy: { cardNumber: 'asc' },
        select: {
            cardNumber: true,
            skus: {
                select: {
                    id: true,
                    rarity: true,
                    saleItems: { select: { referencePrice: true, rutenPrice: true, rutenImageUrl: true, pulledQty: true } },
                    _count: { select: { tickets: true } },
                },
            },
        },
    })
    return cards.map((c) => ({
        cardNumber: c.cardNumber,
        skus: c.skus.map(({ _count, saleItems, ...s }) => ({
            ...s,
            referencePrice: saleItems.find((i) => i.referencePrice !== null)?.referencePrice ?? null,
            rutenPrice: saleItems.find((i) => i.rutenPrice !== null)?.rutenPrice ?? null,
            rutenImageUrl: saleItems.find((i) => i.rutenImageUrl)?.rutenImageUrl ?? null,
            pulledQty: saleItems.find((i) => i.pulledQty !== null)?.pulledQty ?? null,
            tickets: _count.tickets,
        })),
    }))
}

export async function POST(request: Request, { params }: { params: Promise<{ code: string }> }) {
    try {
        const auth = await requireAdmin()
        if ('error' in auth) return auth.error

        const body = await request.json().catch(() => ({}))
        const from = typeof body?.from === 'string' ? body.from : ''
        if (!from) return NextResponse.json({ success: false, error: '請選擇要改的稀有度' }, { status: 400 })
        const to = parseRarityName(body?.to)
        if ('error' in to) return NextResponse.json({ success: false, error: to.error }, { status: 400 })
        if (to.rarity === from) return NextResponse.json({ success: false, error: '新名稱和原本的一樣' }, { status: 400 })

        const { code } = await params
        const box = await prisma.box.findUnique({ where: await shopBoxWhere(code), select: { id: true, mode: true } })
        if (!box) return NextResponse.json({ success: false, error: '找不到此卡盒' }, { status: 404 })
        if (isItemMode(box)) return NextResponse.json({ success: false, error: '周邊不支援批次改稀有度名稱' }, { status: 400 })
        const blocked = await blockIfBusy(auth.user.shopId, box.id, request)
        if (blocked) return blocked

        if (body?.confirm !== true) {
            return NextResponse.json({ success: true, plan: planRarityRename(await loadCards(prisma, box.id), from, to.rarity) })
        }

        const approved = new Set<number>(Array.isArray(body?.mergeSkuIds) ? body.mergeSkuIds.map(Number) : [])
        const result = await prisma.$transaction(async (tx) => {
            // 型錄操作：鎖住卡盒和它所有的販售
            if (!(await lockBoxCatalog(tx, box.id))) throw new BoxConflict('找不到此卡盒')
            const plan = planRarityRename(await loadCards(tx, box.id), from, to.rarity)
            // 預覽後才出現的重複（或預覽時沒確認的）不刪，當成略過
            const merge = plan.merge.filter((m) => approved.has(m.skuId))
            const skipped = [
                ...plan.blocked.map((b) => b.cardNumber),
                ...plan.merge.filter((m) => !approved.has(m.skuId)).map((m) => m.cardNumber),
            ]

            let images: (string | null)[] = []
            if (merge.length > 0) {
                const ids = merge.map((m) => m.skuId)
                images = (await tx.saleItem.findMany({ where: { skuId: { in: ids } }, select: { rutenImageUrl: true } })).map((s) => s.rutenImageUrl)
                // 先確認都還沒人訂，再刪販售品項與品項（外鍵順序）
                const ordered = await tx.cardSku.count({ where: { id: { in: ids }, tickets: { some: {} } } })
                if (ordered > 0) throw new BoxConflict('有稀有度剛剛被訂購，請重新整理後再試')
                await tx.saleItem.deleteMany({ where: { skuId: { in: ids } } })
                const removed = await tx.cardSku.deleteMany({ where: { id: { in: ids }, tickets: { none: {} } } })
                if (removed.count !== ids.length) throw new BoxConflict('有稀有度剛剛被訂購，請重新整理後再試')
            }
            if (plan.rename.length > 0) {
                await tx.cardSku.updateMany({ where: { id: { in: plan.rename.map((r) => r.skuId) } }, data: { rarity: to.rarity } })
            }
            if (plan.rename.length > 0 || merge.length > 0) {
                await tx.auditLog.create({
                    data: {
                        shopId: await getCurrentShopId(),
                        boxId: box.id,
                        actorUserId: auth.user.id,
                        actionType: 'RARITY_RENAME',
                        beforeVal: { rarity: from },
                        afterVal: {
                            rarity: to.rarity,
                            renamed: plan.rename.map((r) => r.cardNumber),
                            merged: merge.map((m) => m.cardNumber),
                            skipped,
                        },
                    },
                })
            }
            return { renamed: plan.rename.length, merged: merge.length, skipped, images }
        })
        deleteImagesAfterResponse(result.images, box.id)
        if (result.renamed > 0 || result.merged > 0) revalidateBox(code)

        const lines = [`已把 ${result.renamed} 張卡的「${from}」改成「${to.rarity}」。`]
        if (result.merged > 0) lines.push(`刪除 ${result.merged} 張卡重複的「${from}」（這些卡已經有「${to.rarity}」）。`)
        if (result.skipped.length > 0) {
            lines.push(`略過 ${result.skipped.length} 張，請手動處理：${result.skipped.slice(0, 20).join('、')}${result.skipped.length > 20 ? '…' : ''}`)
        }
        return NextResponse.json({ success: true, ...result, images: undefined, message: lines.join('\n') })
    } catch (error) {
        if (error instanceof BoxConflict) {
            return NextResponse.json({ success: false, error: error.message }, { status: error.status })
        }
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}
