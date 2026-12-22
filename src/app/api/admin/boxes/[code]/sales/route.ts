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
// - 上架露天（kind: 'STOCK'）不再建立：手上現貨記在品項上（露天・庫存頁補貨、導出）；下面 STOCK 的程式留給搬移前的舊資料，之後整理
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
        // 上架露天不再另開一次販售：一盒一份庫存，手上現貨在露天・庫存頁補上、導出（舊的上架露天搬移時都會結束）
        if (input.kind === 'STOCK') {
            return NextResponse.json({ success: false, error: '上架露天改到「露天・庫存」：補手上現貨後導出露天，不用另外開一次販售' }, { status: 400 })
        }
        if (itemMode) {
            return NextResponse.json({ success: false, error: '周邊商品不開放單卡預購；手上的現貨在「露天・庫存」補上、導出露天' }, { status: 400 })
        }

        // 別台正在匯入或補圖時先不開賣：開賣要依卡表建販售品項，卡表還在變
        const blocked = await blockIfBusy(auth.user.shopId, box.id, request)
        if (blocked) return blocked

        const shopId = await getCurrentShopId()
        const sale = await prisma.$transaction(async (tx) => {
            // 型錄操作與建立販售互斥：鎖住卡盒，確認期間沒有人同時建立販售或改卡表
            if (!(await lockBoxCatalog(tx, box.id))) throw new BoxConflict('找不到此項目')
            if ((await tx.sale.count({ where: { boxId: box.id, kind: 'PREORDER' } })) > 0) {
                throw new BoxConflict('這盒已經開過單卡預購了（一盒只開一次）；剩下的卡和手上現貨在「露天・庫存」上露天')
            }
            // 群內現貨開著（含預約）時不能開預購：同一張卡預購與現貨並存是之後的第 3 步
            if ((await tx.sale.count({ where: { boxId: box.id, kind: 'SHOP', status: 'OPEN', leftoverClosedAt: null } })) > 0) {
                throw new BoxConflict('這盒的群內現貨開放中（或已預約公布），請先到「庫存」頁停止群內現貨再開預購')
            }
            const skus = await tx.cardSku.findMany({ where: { card: { boxId: box.id } }, select: { id: true, rutenPrice: true, rutenImageUrl: true } })
            if (skus.length === 0) throw new BoxConflict('卡盒還沒有卡片，請先匯入卡表')
            const boxSkuIds = new Set(skus.map((s) => s.id))
            if (input.skuIds.some((id) => !boxSkuIds.has(id))) {
                throw new BoxConflict('有品項已經不在這個卡盒（可能剛被移除），請重新整理後再選')
            }

            const created = await tx.sale.create({
                data: { boxId: box.id, kind: 'PREORDER', status: input.publish ? 'OPEN' : 'DRAFT', openAt: input.openAt, closeAt: input.closeAt },
                select: { id: true },
            })
            // 露天價、實卡照存在品項上（card_skus）；新販售的品項帶一份副本（已結束的露天上架看副本，見 lib/ruten/sku-ruten）
            const rutenOf = new Map(skus.map((r) => [r.id, { rutenPrice: r.rutenPrice, rutenImageUrl: r.rutenImageUrl }]))
            await tx.saleItem.createMany({
                data: input.skuIds.map((skuId) => ({ saleId: created.id, skuId, ...rutenOf.get(skuId) })),
            })
            const afterVal: Prisma.InputJsonObject = {
                kind: 'PREORDER',
                openAt: input.openAt,
                closeAt: input.closeAt,
                publish: input.publish,
                skuCount: input.skuIds.length,
                skippedSkuCount: skus.length - input.skuIds.length,
            }
            await tx.auditLog.create({
                data: { shopId, boxId: box.id, saleId: created.id, actorUserId: auth.user.id, actionType: 'SALE_CREATE', afterVal },
            })
            return created
        })

        // 公開的話大廳要馬上出現
        revalidateBox(code, input.publish)
        return NextResponse.json({ success: true, saleId: sale.id })
    } catch (error: unknown) {
        if (error instanceof BoxConflict) return NextResponse.json({ success: false, error: error.message }, { status: error.status })
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}
