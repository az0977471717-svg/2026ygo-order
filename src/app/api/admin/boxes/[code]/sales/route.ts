import { blockIfBusy } from '@/lib/box/box-busy'
import { NextResponse } from 'next/server'
import type { Prisma } from '@/generated/prisma/client'
import { prisma } from '@/lib/core/prisma'
import { requireAdmin } from '@/lib/core/current-user'
import { getCurrentShopId, shopBoxWhere } from '@/lib/core/shop'
import { BoxConflict, lockBoxCatalog } from '@/lib/core/box-lock'
import { revalidateBox } from '@/lib/box/catalog'
import { serverErrorMessage } from '@/lib/core/api-error'
import { parseSaleInput } from '@/lib/sale/sale-input'
import { loadAdminBox } from '@/lib/box/admin-boxes'
import { isItemMode } from '@/lib/box/category'

// GET：卡盒與它所有販售（「賣這盒」頁用來顯示名稱、判斷還能不能開單卡預購），格式同後台卡盒清單
export async function GET(_request: Request, { params }: { params: Promise<{ code: string }> }) {
    try {
        const auth = await requireAdmin()
        if ('error' in auth) return auth.error
        const box = await loadAdminBox(auth.user.shopId, (await params).code)
        if (!box) return NextResponse.json({ success: false, error: '找不到此卡盒' }, { status: 404 })
        return NextResponse.json({ success: true, box })
    } catch (error: unknown) {
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}

// POST：「賣這盒」的最後一步，替這個卡盒建立一次販售
// body 規則見 lib/sale/sale-input：
// - 單卡預購 { kind: 'PREORDER', openAt, closeAt, skuIds, publish }：一盒只能一次（卡盒發售前開），已經有過就不能再建；
//   只有勾選的品項建販售品項（群友只看得到、只能訂這些）；publish = true 時直接公開（OPEN），否則準備中，之後在卡盒設定頁公開
// - 上架露天 { kind: 'STOCK', items: [{ skuId, qty }] }：同時只能開一次（補貨在那次加張數，結束後可以再開），可以跟單卡預購同時進行；準備中、沒有開放 / 截單時間，群友看不到；
//   每個品項都建販售品項，張數 = 手上張數（沒填的算 0），接著到露天導出設定價格
// 已經有的實卡照（露天照片）跟著品項帶到新的販售
// 只有管理員能用
export async function POST(request: Request, { params }: { params: Promise<{ code: string }> }) {
    try {
        const auth = await requireAdmin()
        if ('error' in auth) return auth.error

        const parsed = parseSaleInput(await request.json().catch(() => ({})), new Date())
        if ('error' in parsed) return NextResponse.json({ success: false, error: parsed.error }, { status: 400 })
        const input = parsed.input

        const { code } = await params
        const box = await prisma.box.findUnique({ where: await shopBoxWhere(code), select: { id: true, mode: true } })
        if (!box) return NextResponse.json({ success: false, error: '找不到此項目' }, { status: 404 })
        const itemMode = isItemMode(box)
        if (itemMode && input.kind === 'PREORDER') {
            return NextResponse.json({ success: false, error: '周邊商品目前僅支援上架露天，不開放單卡預購' }, { status: 400 })
        }

        // 別台正在匯入或補圖時先不開賣：開賣要依卡表建販售品項，卡表還在變
        const blocked = await blockIfBusy(auth.user.shopId, box.id, request)
        if (blocked) return blocked

        const shopId = await getCurrentShopId()
        const sale = await prisma.$transaction(async (tx) => {
            // 型錄操作與建立販售互斥：鎖住卡盒，確認期間沒有人同時建立販售或改卡表
            if (!(await lockBoxCatalog(tx, box.id))) throw new BoxConflict('找不到此項目')
            if (input.kind === 'PREORDER' && (await tx.sale.count({ where: { boxId: box.id, kind: 'PREORDER' } })) > 0) {
                throw new BoxConflict('這盒已經開過單卡預購了（一盒只開一次）；剩下的卡可以「上架露天」')
            }
            if (input.kind === 'STOCK' && (await tx.sale.count({ where: { boxId: box.id, kind: 'STOCK', status: { not: 'ARCHIVED' } } })) > 0) {
                throw new BoxConflict('已經有一次露天上架開著（同時只能一次）；補貨請在那次的露天導出頁加數量，要重開請先結束')
            }
            const skus = await tx.cardSku.findMany({ where: { card: { boxId: box.id } }, select: { id: true } })
            if (skus.length === 0) throw new BoxConflict(itemMode ? '還沒有商品，請先到商品清單新增' : '卡盒還沒有卡片，請先匯入卡表')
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
            // 實卡照跟著品項走：依販售建立順序由舊到新讀取，Map 會保留最近一次販售拍過的照片
            const photos = await tx.saleItem.findMany({
                where: { sale: { boxId: box.id }, rutenImageUrl: { not: null } },
                orderBy: { saleId: 'asc' },
                select: { skuId: true, rutenImageUrl: true },
            })
            const photoOf = new Map(photos.map((p) => [p.skuId, p.rutenImageUrl]))
            let afterVal: Prisma.InputJsonObject
            if (input.kind === 'PREORDER') {
                await tx.saleItem.createMany({
                    data: input.skuIds.map((skuId) => ({ saleId: created.id, skuId, rutenImageUrl: photoOf.get(skuId) ?? null })),
                })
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
                    data: skus.map((s) => ({ saleId: created.id, skuId: s.id, pulledQty: qtyOf.get(s.id) ?? 0, rutenImageUrl: photoOf.get(s.id) ?? null })),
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
