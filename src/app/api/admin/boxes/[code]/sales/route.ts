import { NextResponse } from 'next/server'
import type { Prisma } from '@/generated/prisma/client'
import { prisma } from '@/lib/core/prisma'
import { requireAdmin } from '@/lib/core/current-user'
import { getCurrentShopId, shopBoxWhere } from '@/lib/core/shop'
import { BoxConflict, lockBoxCatalog } from '@/lib/core/box-lock'
import { revalidateBox } from '@/lib/box/catalog'
import { serverErrorMessage } from '@/lib/core/api-error'
import { parseSaleInput } from '@/lib/sale/sale-input'

// 選卡盒精靈的最後一步：替這個卡盒建立販售（目前一盒一次販售，已經有販售就不能再建）
// body 規則見 lib/sale/sale-input：
// - 開團賣單卡 { kind: 'PREORDER', openAt, closeAt, skuIds, publish }：只有勾選的品項建販售品項（群友只看得到、只能訂這些）；
//   publish = true 時直接公開（OPEN），否則準備中，之後在卡盒設定頁公開
// - 直接上露天 { kind: 'STOCK', items: [{ skuId, qty }] }：準備中、沒有開放 / 截單時間，群友看不到；
//   每個品項都建販售品項，開出張數 = 手上張數（沒填的算 0），接著到露天導出設定價格
// 只有管理員能用
export async function POST(request: Request, { params }: { params: Promise<{ code: string }> }) {
    try {
        const auth = await requireAdmin()
        if ('error' in auth) return auth.error

        const parsed = parseSaleInput(await request.json().catch(() => ({})), new Date())
        if ('error' in parsed) return NextResponse.json({ success: false, error: parsed.error }, { status: 400 })
        const input = parsed.input

        const { code } = await params
        const box = await prisma.box.findUnique({ where: await shopBoxWhere(code), select: { id: true } })
        if (!box) return NextResponse.json({ success: false, error: '找不到此卡盒' }, { status: 404 })

        const shopId = await getCurrentShopId()
        const sale = await prisma.$transaction(async (tx) => {
            // 型錄操作與建立販售互斥：鎖住卡盒，確認期間沒有人同時建立販售或改卡表
            if (!(await lockBoxCatalog(tx, box.id))) throw new BoxConflict('找不到此卡盒')
            if ((await tx.sale.count({ where: { boxId: box.id } })) > 0) {
                throw new BoxConflict('這個卡盒已經有販售了（目前一盒只能一次販售），請到卡盒設定頁管理')
            }
            const skus = await tx.cardSku.findMany({ where: { card: { boxId: box.id } }, select: { id: true } })
            if (skus.length === 0) throw new BoxConflict('卡盒還沒有卡片，請先匯入卡表')
            const boxSkuIds = new Set(skus.map((s) => s.id))
            const requested = input.kind === 'PREORDER' ? input.skuIds : input.items.map((i) => i.skuId)
            if (requested.some((id) => !boxSkuIds.has(id))) {
                throw new BoxConflict('有品項已經不在這個卡盒（可能剛被移除），請重新整理後再選')
            }

            const created = await tx.sale.create({
                data:
                    input.kind === 'PREORDER'
                        ? { boxId: box.id, kind: 'PREORDER', status: input.publish ? 'OPEN' : 'DRAFT', openAt: input.openAt, closeAt: input.closeAt }
                        : { boxId: box.id, kind: 'STOCK', status: 'DRAFT' },
                select: { id: true },
            })
            let afterVal: Prisma.InputJsonObject
            if (input.kind === 'PREORDER') {
                await tx.saleItem.createMany({ data: input.skuIds.map((skuId) => ({ saleId: created.id, skuId })) })
                afterVal = {
                    kind: 'PREORDER',
                    openAt: input.openAt,
                    closeAt: input.closeAt,
                    publish: input.publish,
                    skuCount: input.skuIds.length,
                    skippedSkuCount: skus.length - input.skuIds.length,
                }
            } else {
                const qtyOf = new Map(input.items.map((i) => [i.skuId, i.qty]))
                await tx.saleItem.createMany({
                    data: skus.map((s) => ({ saleId: created.id, skuId: s.id, pulledQty: qtyOf.get(s.id) ?? 0 })),
                })
                afterVal = {
                    kind: 'STOCK',
                    skuCount: input.items.filter((i) => i.qty > 0).length,
                    totalQty: input.items.reduce((sum, i) => sum + i.qty, 0),
                }
            }
            await tx.auditLog.create({
                data: { shopId, boxId: box.id, saleId: created.id, actorUserId: auth.user.id, actionType: 'SALE_CREATE', afterVal },
            })
            return created
        })

        // 公開的話大廳要馬上出現
        revalidateBox(code, input.kind === 'PREORDER' && input.publish)
        return NextResponse.json({ success: true, saleId: sale.id })
    } catch (error: unknown) {
        if (error instanceof BoxConflict) return NextResponse.json({ success: false, error: error.message }, { status: error.status })
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}
