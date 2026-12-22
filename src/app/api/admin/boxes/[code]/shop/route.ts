import { NextResponse } from 'next/server'
import { prisma } from '@/lib/core/prisma'
import { requireAdmin, requireStaff } from '@/lib/core/current-user'
import { getCurrentShopId, shopBoxWhere } from '@/lib/core/shop'
import { serverErrorMessage } from '@/lib/core/api-error'
import { BoxConflict, lockBoxCatalog } from '@/lib/core/box-lock'
import { parseExpected, staleItems } from '@/lib/core/stale-values'
import { StaleValueConflict, skuLabels, staleConflict } from '@/lib/core/stale-conflict'
import { groupIdsBy } from '@/lib/core/group-ids'
import { revalidateBox } from '@/lib/box/catalog'
import { revalidateLobbyLeftovers } from '@/lib/order/lobby-leftovers'
import { parseOpenAt, parseShopPrice, shopOpenBlock, shopState, MAX_SHOP_PRICE } from '@/lib/shop/shop-rules'

// 群內現貨（sales.kind = SHOP，一盒最多一個；規則見 lib/shop/shop-rules）
// - GET：這盒的群內現貨狀態與能不能開
// - POST（管理員）：body { action: 'open', openAt?: ISO 字串 | null }  公布（沒給或過去的時間 = 現在）或預約公布；停止後再開也走這裡
//                   body { action: 'stop' }  停止：群友不能再下單，已下單沒結帳的照樣可以結帳
// - PUT（店長／助手）：設定現貨價  body { items: [{ skuId, shopPrice: number | null, expected? }] }
//   shopPrice = null 清掉（沿用群友價）；expected 是載入時看到的現貨價，有人剛改過整批不存、回 409（lib/core/stale-values）
// 開、停、改價都先鎖卡盒（lockBoxCatalog），跟下單、庫存操作依序執行；都寫操作紀錄，開停會清大廳與卡盒頁快取

async function findBox(code: string) {
    return prisma.box.findUnique({ where: await shopBoxWhere(code), select: { id: true } })
}

const shopSelect = { id: true, status: true, openAt: true, leftoverClosedAt: true } as const

async function loadState(boxId: number) {
    const [shop, preorder] = await Promise.all([
        prisma.sale.findFirst({ where: { boxId, kind: 'SHOP' }, select: shopSelect }),
        prisma.sale.findFirst({ where: { boxId, kind: 'PREORDER' }, select: { status: true, allocatedAt: true, pricesLockedAt: true } }),
    ])
    return {
        shop: shop && { id: shop.id, openAt: shop.openAt?.toISOString() ?? null, stoppedAt: shop.leftoverClosedAt?.toISOString() ?? null },
        state: shopState(shop),
        hasPreorder: !!preorder,
        openBlock: shopOpenBlock(preorder),
    }
}

export async function GET(_request: Request, { params }: { params: Promise<{ code: string }> }) {
    try {
        const auth = await requireStaff()
        if ('error' in auth) return auth.error
        const box = await findBox((await params).code)
        if (!box) return NextResponse.json({ success: false, error: '找不到此卡盒' }, { status: 404 })
        return NextResponse.json({ success: true, ...(await loadState(box.id)) })
    } catch (error) {
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}

export async function POST(request: Request, { params }: { params: Promise<{ code: string }> }) {
    try {
        const auth = await requireAdmin()
        if ('error' in auth) return auth.error
        const code = (await params).code
        const body = await request.json().catch(() => ({}))
        const action = body?.action
        if (action !== 'open' && action !== 'stop') return NextResponse.json({ success: false, error: '參數錯誤' }, { status: 400 })
        const when = action === 'open' ? parseOpenAt(body?.openAt) : null
        if (when && !when.ok) return NextResponse.json({ success: false, error: when.error }, { status: 400 })

        const box = await findBox(code)
        if (!box) return NextResponse.json({ success: false, error: '找不到此卡盒' }, { status: 404 })
        const shopId = await getCurrentShopId()

        const message = await prisma.$transaction(async (tx) => {
            if (!(await lockBoxCatalog(tx, box.id))) throw new BoxConflict('找不到此卡盒')
            const [shop, preorder] = await Promise.all([
                tx.sale.findFirst({ where: { boxId: box.id, kind: 'SHOP' }, select: shopSelect }),
                tx.sale.findFirst({ where: { boxId: box.id, kind: 'PREORDER' }, select: { status: true, allocatedAt: true, pricesLockedAt: true } }),
            ])
            const before = shopState(shop)
            if (action === 'stop') {
                if (!shop || before === 'DRAFT' || before === 'STOPPED') throw new BoxConflict('群內現貨沒有開放，不用停止')
                await tx.sale.update({ where: { id: shop.id }, data: { leftoverClosedAt: new Date() } })
                await tx.auditLog.create({
                    data: { shopId, boxId: box.id, saleId: shop.id, actorUserId: auth.user.id, actionType: 'SHOP_STOP', beforeVal: { state: before } },
                })
                return before === 'SCHEDULED' ? '已取消預約公布' : '已停止群內現貨（已下單還沒結帳的照樣可以結帳）'
            }

            const blocked = shopOpenBlock(preorder)
            if (blocked) throw new BoxConflict(blocked)
            if (before === 'OPEN') throw new BoxConflict('群內現貨已經開放中')
            const openAt = (when as { ok: true; openAt: Date }).openAt
            const data = { status: 'OPEN', openAt, leftoverClosedAt: null }
            const saleId = shop
                ? (await tx.sale.update({ where: { id: shop.id }, data, select: { id: true } })).id
                : (await tx.sale.create({ data: { boxId: box.id, kind: 'SHOP', ...data }, select: { id: true } })).id
            const scheduled = openAt > new Date()
            await tx.auditLog.create({
                data: {
                    shopId,
                    boxId: box.id,
                    saleId,
                    actorUserId: auth.user.id,
                    actionType: 'SHOP_OPEN',
                    beforeVal: { state: before },
                    afterVal: { openAt: openAt.toISOString(), scheduled },
                },
            })
            return scheduled ? `已預約 ${openAt.toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', hour12: false })} 公布群內現貨` : '已公布群內現貨'
        })
        revalidateBox(code)
        revalidateLobbyLeftovers()
        return NextResponse.json({ success: true, message, ...(await loadState(box.id)) })
    } catch (error) {
        if (error instanceof BoxConflict) return NextResponse.json({ success: false, error: error.message }, { status: error.status })
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}

export async function PUT(request: Request, { params }: { params: Promise<{ code: string }> }) {
    try {
        const auth = await requireStaff()
        if ('error' in auth) return auth.error
        const code = (await params).code
        const body = await request.json().catch(() => ({}))
        if (!Array.isArray(body?.items) || body.items.length === 0) return NextResponse.json({ success: false, error: '缺少 items' }, { status: 400 })
        const items: { skuId: number; shopPrice: number | null; expected?: number | null }[] = []
        for (const item of body.items) {
            const skuId = Number(item?.skuId)
            const price = parseShopPrice(item?.shopPrice)
            const expected = parseExpected(item?.expected)
            if (!Number.isInteger(skuId) || !price.ok || expected === 'invalid') {
                return NextResponse.json({ success: false, error: `現貨價需為 0 ~ ${MAX_SHOP_PRICE.toLocaleString()} 的整數` }, { status: 400 })
            }
            items.push({ skuId, shopPrice: price.value, ...(expected !== undefined ? { expected } : {}) })
        }
        const skuIds = [...new Set(items.map((i) => i.skuId))]
        if (skuIds.length !== items.length) return NextResponse.json({ success: false, error: '同一個品項重複出現，請重新整理後再試' }, { status: 400 })

        const box = await findBox(code)
        if (!box) return NextResponse.json({ success: false, error: '找不到此卡盒' }, { status: 404 })
        const shopId = await getCurrentShopId()
        await prisma.$transaction(async (tx) => {
            if (!(await lockBoxCatalog(tx, box.id))) throw new BoxConflict('找不到此卡盒')
            const current = await tx.cardSku.findMany({ where: { id: { in: skuIds }, card: { boxId: box.id } }, select: { id: true, shopPrice: true } })
            if (current.length !== skuIds.length) throw new BoxConflict('包含不屬於此卡盒的品項', 400)
            const currentPrice = new Map(current.map((c) => [c.id, c.shopPrice]))
            const stale = staleItems(items, currentPrice)
            if (stale.length > 0) {
                throw staleConflict(stale, currentPrice, await skuLabels(tx, stale.map((s) => s.skuId)), (v) => (v === null ? '沿用群友價' : `$${v}`))
            }
            for (const [shopPrice, ids] of groupIdsBy(items, (i) => i.shopPrice, (i) => i.skuId)) {
                await tx.cardSku.updateMany({ where: { id: { in: ids } }, data: { shopPrice } })
            }
            await tx.auditLog.create({
                data: {
                    shopId,
                    boxId: box.id,
                    actorUserId: auth.user.id,
                    actionType: 'SHOP_PRICE_UPDATE',
                    afterVal: { items: items.map(({ skuId, shopPrice }) => ({ skuId, shopPrice, before: currentPrice.get(skuId) ?? null })) },
                },
            })
        })
        revalidateBox(code)
        revalidateLobbyLeftovers()
        return NextResponse.json({ success: true })
    } catch (error) {
        if (error instanceof StaleValueConflict) return NextResponse.json({ success: false, error: error.message, conflicts: error.conflicts }, { status: 409 })
        if (error instanceof BoxConflict) return NextResponse.json({ success: false, error: error.message }, { status: error.status })
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}
