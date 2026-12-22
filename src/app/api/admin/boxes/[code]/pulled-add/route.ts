import { getCurrentShopId, shopSaleWhere } from '@/lib/core/shop'
import { NextResponse } from 'next/server'
import { Prisma } from '@/generated/prisma/client'
import { prisma } from '@/lib/core/prisma'
import { requireStaff } from '@/lib/core/current-user'
import { revalidateBox } from '@/lib/box/catalog'
import { BoxConflict, lockSaleInBox } from '@/lib/core/box-lock'
import { fillAfterIncrease } from '@/lib/order/leftover'
import { serverErrorMessage } from '@/lib/core/api-error'
import { parseAppendRequestId } from '@/lib/box/append-request'

// 追加開盒：同一個卡盒再開盒，只填「這次新開出幾張」，由伺服器加到原本的開出張數上
// body: { items: [{ skuId, add }], requestId }
// - requestId：前端產生的送出編號；同一卡盒的操作紀錄已有這個編號就不再追加（網路中斷後重送不會加兩次）
// - 原本的開出張數、配卡紀錄都不會被改動；操作紀錄記下每個品項追加的張數（PULLED_QTY_ADD）
// - 已公布配卡時：新開出的卡一律先依號碼牌補給「還在排隊、沒配到」的群友
//   （規則與退卡遞補相同：還沒結帳、沒退過這張卡），剩下的才變剩卡
//   不提供「全部變剩卡」：剩卡計算本來就會先保留給還能遞補的排隊者，不補的話卡會卡住（既不配也不能賣）
// - 還沒公布配卡：只加張數，公布時會依號碼牌分配
// - 追加後的張數不能超過開出張數的上限（與開盒配卡的 MAX_PULLED 相同）
// - 一次最多 MAX_ITEMS 項；張數一次更新完，交易時間上限放寬（與公布配卡相同），品項多也不會逾時

const MAX_ADD = 999
const MAX_PULLED = 999
const MAX_ITEMS = 300

export async function POST(request: Request, { params }: { params: Promise<{ code: string }> }) {
    try {
        const auth = await requireStaff()
        if ('error' in auth) return auth.error

        const body = await request.json().catch(() => ({}))
        if (!Array.isArray(body?.items)) {
            return NextResponse.json({ success: false, error: '參數錯誤' }, { status: 400 })
        }
        const items: { skuId: number; add: number }[] = []
        for (const item of body.items) {
            const skuId = Number(item?.skuId)
            const add = Number(item?.add)
            if (!Number.isInteger(skuId) || !Number.isInteger(add) || add < 1 || add > MAX_ADD) {
                return NextResponse.json({ success: false, error: `追加張數需為 1 ~ ${MAX_ADD} 的整數` }, { status: 400 })
            }
            items.push({ skuId, add })
        }
        if (items.length === 0) return NextResponse.json({ success: false, error: '沒有要追加的張數' }, { status: 400 })
        if (items.length > MAX_ITEMS) {
            return NextResponse.json({ success: false, error: `一次最多追加 ${MAX_ITEMS} 項，請分批` }, { status: 400 })
        }
        if (new Set(items.map((i) => i.skuId)).size !== items.length) {
            return NextResponse.json({ success: false, error: '品項重複' }, { status: 400 })
        }
        const requestId = parseAppendRequestId(body?.requestId)
        if (!requestId) {
            return NextResponse.json({ success: false, error: '缺少送出編號，請重新整理頁面後再追加' }, { status: 400 })
        }

        const { code } = await params
        // found：這盒的販售（目前一盒一次販售）
        const found = await prisma.sale.findFirst({ where: await shopSaleWhere(code), select: { id: true, boxId: true } })
        if (!found) return NextResponse.json({ success: false, error: '找不到此卡盒' }, { status: 404 })

        const result = await prisma.$transaction(async (tx) => {
            // 鎖住卡盒：與公布配卡、剩卡加購、退卡遞補依序執行
            const current = await lockSaleInBox(tx, found.id, found.boxId)
            if (!current) throw new BoxConflict('找不到此卡盒')
            if (current.status === 'ARCHIVED') throw new BoxConflict('這盒的單卡預購已結束，不能再加開出張數')

            // 同一個送出編號已經追加過（例如回應在網路上斷掉後重送）：不再追加。鎖住卡盒後才查，同時重送也不會兩筆都過
            const done = await tx.auditLog.findFirst({
                where: { saleId: found.id, actionType: 'PULLED_QTY_ADD', afterVal: { path: ['requestId'], equals: requestId } },
                select: { id: true },
            })
            if (done) return { duplicate: true as const }

            const skuIds = items.map((i) => i.skuId)
            const skus = await tx.saleItem.findMany({
                where: { saleId: found.id, skuId: { in: skuIds } },
                select: { skuId: true, pulledQty: true },
            })
            if (skus.length !== skuIds.length) throw new BoxConflict('包含不屬於此卡盒的品項')
            const before = new Map(skus.map((s) => [s.skuId, s.pulledQty]))
            const over = items.filter((i) => (before.get(i.skuId) ?? 0) + i.add > MAX_PULLED)
            if (over.length > 0) {
                throw new BoxConflict(`追加後的開出張數不能超過 ${MAX_PULLED} 張（有 ${over.length} 項超過）`, 400)
            }

            // 原本的張數 + 追加（原本沒填當成 0），一次更新完
            const values = Prisma.join(items.map((i) => Prisma.sql`(${i.skuId}::int, ${i.add}::int)`))
            await tx.$executeRaw`
                UPDATE sale_items AS i SET pulled_qty = COALESCE(i.pulled_qty, 0) + v.add_qty
                FROM (VALUES ${values}) AS v(sku_id, add_qty)
                WHERE i.sale_id = ${found.id} AND i.sku_id = v.sku_id`

            // 已公布配卡：先補給排隊的群友（每個品項最多補追加的張數，也不超過可配的張數），剩下的才變剩卡
            const promoted = current.allocatedAt
                ? await fillAfterIncrease(tx, found.id, new Map(items.map((i) => [i.skuId, i.add])))
                : []

            await tx.auditLog.create({
                data: {
                    shopId: await getCurrentShopId(),
                    boxId: found.boxId,
                    saleId: found.id,
                    actorUserId: auth.user.id,
                    actionType: 'PULLED_QTY_ADD',
                    beforeVal: { pulledQty: Object.fromEntries(before) },
                    afterVal: { add: Object.fromEntries(items.map((i) => [i.skuId, i.add])), promoted, requestId },
                    ticketIds: promoted.flatMap((p) => p.ticketIds),
                },
            })
            return {
                duplicate: false as const,
                promotedCount: promoted.reduce((sum, p) => sum + p.ticketIds.length, 0),
                published: !!current.allocatedAt,
            }
        }, { timeout: 20000 })

        if (result.duplicate) {
            return NextResponse.json({
                success: true,
                message: '這次追加先前已經完成了（可能是網路中斷後重送），張數沒有再增加。',
            })
        }

        revalidateBox(code)
        const added = items.reduce((sum, i) => sum + i.add, 0)
        return NextResponse.json({
            success: true,
            message:
                `已追加 ${items.length} 項、共 ${added} 張。` +
                (result.published
                    ? `\n補給排隊的群友 ${result.promotedCount} 張，庫存增加 ${added - result.promotedCount} 張。`
                    : ''),
        })
    } catch (error) {
        if (error instanceof BoxConflict) {
            return NextResponse.json({ success: false, error: error.message }, { status: error.status })
        }
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}
