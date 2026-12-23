import { NextResponse } from 'next/server'
import { prisma } from '@/lib/core/prisma'
import { requireAdmin, requireStaff } from '@/lib/core/current-user'
import { getCurrentShopId } from '@/lib/core/shop'
import { serverErrorMessage } from '@/lib/core/api-error'
import { BoxConflict, lockBox, lockBoxCatalog } from '@/lib/core/box-lock'
import { revalidateBox } from '@/lib/box/catalog'
import { BOX_PREORDER, MAX_ARRIVED, boxPhase, parseBoxSaleInput, parsePrice, raisedPriceError } from '@/lib/box-preorder/box-preorder-rules'
import { closeOrdering, findBoxPreorder, groupTotal, publishArrival, tiersOf } from '@/lib/box-preorder/box-preorder'
import { loadAdminBoxView } from '@/lib/box-preorder/admin-view'
import { PrivateDenied, setCostPrice } from '@/lib/box-preorder/private'

// 整盒預購（sales.kind = BOX_PREORDER，一盒最多一個；規則見 lib/box-preorder/box-preorder-rules）
// - GET（店長／助手）：管理頁資料；成本價、專屬價只給管理員（lib/box-preorder/admin-view）
// - POST（管理員）：開團 { basePrice, tiers?, openAt, closeAt, maxPerUser?, costPrice?, publish? }；只有卡盒型錄能開，不需要卡表
// - PATCH（管理員）：body.action =
//     'update'  { basePrice, tiers, openAt, closeAt, maxPerUser, costPrice? }：準備中自由改；開放後價格只能調降
//     'open'    開放喊單（準備中 → 喊單中；開放時間沒到就是預約開放）
//     'close'   截單叫貨（之後群友不能自己改；店長代為退盒）
//     'arrive'  { arrived, finalPrice }：公布到貨並定版（依號碼牌配盒、停用的跳過）
//     'archive' 結束（還有配到沒結帳的停用者時擋下）
// 改動都鎖這次販售，寫操作紀錄，清大廳與卡盒頁快取

type Params = { params: Promise<{ code: string }> }

const fail = (error: string, status = 400) => NextResponse.json({ success: false, error }, { status })

function handle(error: unknown) {
    if (error instanceof BoxConflict) return fail(error.message, error.status)
    if (error instanceof PrivateDenied) return fail(error.message, 403)
    return fail(serverErrorMessage(error), 500)
}

export async function GET(_request: Request, { params }: Params) {
    try {
        const auth = await requireStaff()
        if ('error' in auth) return auth.error
        const view = await loadAdminBoxView(auth.user, await getCurrentShopId(), (await params).code)
        if (!view) return fail('找不到此卡盒', 404)
        return NextResponse.json({ success: true, ...view })
    } catch (error) {
        return handle(error)
    }
}

export async function POST(request: Request, { params }: Params) {
    try {
        const auth = await requireAdmin()
        if ('error' in auth) return auth.error
        const code = (await params).code
        const shopId = await getCurrentShopId()
        const body = await request.json().catch(() => ({}))
        const parsed = parseBoxSaleInput(body, new Date())
        if (!parsed.ok) return fail(parsed.error)
        const input = parsed.input
        const box = await prisma.box.findUnique({ where: { shopId_code: { shopId, code } }, select: { id: true, mode: true } })
        if (!box) return fail('找不到此卡盒', 404)
        if (box.mode !== 'CATALOG') return fail('周邊不能開整盒預購')

        await prisma.$transaction(async (tx) => {
            if (!(await lockBoxCatalog(tx, box.id))) throw new BoxConflict('找不到此卡盒')
            if ((await tx.sale.count({ where: { boxId: box.id, kind: BOX_PREORDER } })) > 0) throw new BoxConflict('這盒已經開過整盒預購')
            const sale = await tx.sale.create({
                data: {
                    boxId: box.id,
                    kind: BOX_PREORDER,
                    status: body?.publish === true ? 'OPEN' : 'DRAFT',
                    openAt: input.openAt,
                    closeAt: input.closeAt,
                    boxPrice: input.basePrice,
                    boxMaxPerUser: input.maxPerUser,
                    boxTiers: { create: input.tiers },
                },
                select: { id: true },
            })
            if (input.costPrice !== undefined) await setCostPrice(auth.user, tx, sale.id, input.costPrice)
            await tx.auditLog.create({
                data: {
                    shopId,
                    boxId: box.id,
                    saleId: sale.id,
                    actorUserId: auth.user.id,
                    actionType: 'BOX_PREORDER_CREATE',
                    afterVal: {
                        basePrice: input.basePrice,
                        tiers: input.tiers,
                        openAt: input.openAt.toISOString(),
                        closeAt: input.closeAt.toISOString(),
                        maxPerUser: input.maxPerUser,
                        publish: body?.publish === true,
                        costPrice: input.costPrice ?? null,
                    },
                },
            })
        })
        // 立即清除（不先給舊頁面）：卡盒頁的整盒預購分頁看快取的標頭，開團、開放、結束後第一位群友就要看到新頁面
        revalidateBox(code, true)
        return NextResponse.json({ success: true, message: body?.publish === true ? '已開整盒預購並開放喊單' : '已建立整盒預購（準備中）', ...(await loadAdminBoxView(auth.user, shopId, code)) })
    } catch (error) {
        return handle(error)
    }
}

export async function PATCH(request: Request, { params }: Params) {
    try {
        const auth = await requireAdmin()
        if ('error' in auth) return auth.error
        const code = (await params).code
        const shopId = await getCurrentShopId()
        const body = await request.json().catch(() => ({}))
        const action = body?.action
        const sale = await findBoxPreorder(prisma, shopId, code)
        if (!sale) return fail('這盒沒有整盒預購', 404)
        const log = (tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0], actionType: string, beforeVal: object | undefined, afterVal: object | undefined) =>
            tx.auditLog.create({ data: { shopId, boxId: sale.boxId, saleId: sale.id, actorUserId: auth.user.id, actionType, beforeVal, afterVal } })
        let message = ''

        if (action === 'update') {
            const phase = boxPhase(sale)
            if (phase !== 'DRAFT' && phase !== 'SCHEDULED' && phase !== 'OPEN') return fail('截單叫貨後不能再改設定')
            const parsed = parseBoxSaleInput(body, new Date(), true)
            if (!parsed.ok) return fail(parsed.error)
            const input = parsed.input
            await prisma.$transaction(async (tx) => {
                const locked = await lockBox(tx, sale.id)
                if (!locked) throw new BoxConflict('找不到這個整盒預購')
                const now = boxPhase(locked)
                if (now !== 'DRAFT' && now !== 'SCHEDULED' && now !== 'OPEN') throw new BoxConflict('截單叫貨後不能再改設定')
                const current = await tx.sale.findUniqueOrThrow({ where: { id: sale.id }, select: { boxPrice: true, boxMaxPerUser: true, boxTiers: { select: { minBoxes: true, unitPrice: true } } } })
                const before = { basePrice: current.boxPrice ?? 0, tiers: tiersOf(current) }
                if (now !== 'DRAFT') {
                    const raised = raisedPriceError(before, { basePrice: input.basePrice, tiers: input.tiers })
                    if (raised) throw new BoxConflict(raised)
                }
                await tx.saleBoxTier.deleteMany({ where: { saleId: sale.id } })
                await tx.sale.update({
                    where: { id: sale.id },
                    data: { boxPrice: input.basePrice, openAt: input.openAt, closeAt: input.closeAt, boxMaxPerUser: input.maxPerUser, boxTiers: { create: input.tiers } },
                })
                if (input.costPrice !== undefined) await setCostPrice(auth.user, tx, sale.id, input.costPrice)
                await log(
                    tx,
                    'BOX_PREORDER_UPDATE',
                    { ...before, maxPerUser: current.boxMaxPerUser },
                    { basePrice: input.basePrice, tiers: input.tiers, openAt: input.openAt.toISOString(), closeAt: input.closeAt.toISOString(), maxPerUser: input.maxPerUser, ...(input.costPrice !== undefined ? { costPrice: input.costPrice } : {}) }
                )
            })
            message = '已儲存'
        } else if (action === 'open') {
            await prisma.$transaction(async (tx) => {
                const locked = await lockBox(tx, sale.id)
                if (!locked || locked.status !== 'DRAFT') throw new BoxConflict('只有準備中的整盒預購可以開放')
                if (!locked.closeAt || locked.closeAt <= new Date()) throw new BoxConflict('叫貨時間已經過了，請先修改時間')
                await tx.sale.update({ where: { id: sale.id }, data: { status: 'OPEN' } })
                await log(tx, 'BOX_PREORDER_OPEN', undefined, { openAt: locked.openAt?.toISOString() ?? null })
            })
            message = sale.openAt && sale.openAt > new Date() ? '已預約開放喊單' : '已開放喊單'
        } else if (action === 'close') {
            await prisma.$transaction(async (tx) => {
                await closeOrdering(tx, sale.id)
                await log(tx, 'BOX_PREORDER_CLOSE', undefined, { total: await groupTotal(tx, sale.id, shopId) })
            })
            message = '已截單叫貨：群友不能再自己改，有需要由店長代為退盒'
        } else if (action === 'arrive') {
            const arrived = body?.arrived
            if (typeof arrived !== 'number' || !Number.isInteger(arrived) || arrived < 0 || arrived > MAX_ARRIVED) return fail(`實到盒數需為 0 ~ ${MAX_ARRIVED} 的整數`)
            const price = parsePrice(body?.finalPrice, '最終每盒價')
            if (!price.ok) return fail(price.error)
            const r = await prisma.$transaction(async (tx) => {
                const result = await publishArrival(tx, { saleId: sale.id, shopId, arrived, finalPrice: price.value })
                await log(tx, 'BOX_PREORDER_ARRIVE', undefined, { arrived, finalPrice: price.value, ...result })
                return result
            })
            message = r.waiting > 0 ? `已公布到貨：配出 ${r.allocated} 盒，${r.waiting} 盒這次沒到貨` : `已公布到貨：配出 ${r.allocated} 盒`
        } else if (action === 'archive') {
            await prisma.$transaction(async (tx) => {
                const locked = await lockBox(tx, sale.id)
                if (!locked || locked.status === 'ARCHIVED') throw new BoxConflict('已經結束了')
                if (locked.allocatedAt) {
                    const blocked = await tx.order.count({
                        where: { saleId: sale.id, checkedOutAt: null, boxTickets: { some: { status: 'ACTIVE', isAllocated: true } }, user: { memberships: { some: { shopId, status: 'DISABLED' } } } },
                    })
                    if (blocked > 0) throw new BoxConflict(`還有 ${blocked} 位停用的會員配到盒子沒結帳，請先代為退盒`)
                }
                await tx.sale.update({ where: { id: sale.id }, data: { status: 'ARCHIVED', statusBeforeArchive: locked.status } })
                await log(tx, 'BOX_PREORDER_ARCHIVE', { status: locked.status }, undefined)
            })
            message = '已結束整盒預購'
        } else {
            return fail('參數錯誤')
        }
        // 立即清除（不先給舊頁面）：卡盒頁的整盒預購分頁看快取的標頭，開團、開放、結束後第一位群友就要看到新頁面
        revalidateBox(code, true)
        return NextResponse.json({ success: true, message, ...(await loadAdminBoxView(auth.user, shopId, code)) })
    } catch (error) {
        return handle(error)
    }
}
