import { NextResponse } from 'next/server'
import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { requireAdmin } from '@/lib/current-user'
import { revalidateBox } from '@/lib/catalog'
import { BoxConflict, lockBox } from '@/lib/box-lock'
import { backfillCandidates, returnedUsersBySku } from '@/lib/leftover'
import { serverErrorMessage } from '@/lib/api-error'

// 追加開盒：同一個卡盒再開一盒（或多盒），只填「這次新開出幾張」，由伺服器加到原本的開出張數上
// body: { items: [{ skuId, add }] }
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
        const auth = await requireAdmin()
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

        const { code } = await params
        const found = await prisma.box.findUnique({ where: { code }, select: { id: true } })
        if (!found) return NextResponse.json({ success: false, error: '找不到此卡盒' }, { status: 404 })

        const result = await prisma.$transaction(async (tx) => {
            // 鎖住卡盒：與公布配卡、剩卡加購、退卡遞補依序執行
            const current = await lockBox(tx, found.id)
            if (!current) throw new BoxConflict('找不到此卡盒')
            if (current.status === 'ARCHIVED') throw new BoxConflict('此卡盒已封存，請先重新開團')

            const skuIds = items.map((i) => i.skuId)
            const skus = await tx.cardSku.findMany({
                where: { id: { in: skuIds }, card: { boxId: found.id } },
                select: { id: true, pulledQty: true },
            })
            if (skus.length !== skuIds.length) throw new BoxConflict('包含不屬於此卡盒的品項')
            const before = new Map(skus.map((s) => [s.id, s.pulledQty]))
            const over = items.filter((i) => (before.get(i.skuId) ?? 0) + i.add > MAX_PULLED)
            if (over.length > 0) {
                throw new BoxConflict(`追加後的開出張數不能超過 ${MAX_PULLED} 張（有 ${over.length} 項超過）`, 400)
            }

            // 原本的張數 + 追加（原本沒填當成 0），一次更新完
            const values = Prisma.join(items.map((i) => Prisma.sql`(${i.skuId}::int, ${i.add}::int)`))
            await tx.$executeRaw`
                UPDATE card_skus AS c SET pulled_qty = COALESCE(c.pulled_qty, 0) + v.add_qty
                FROM (VALUES ${values}) AS v(sku_id, add_qty)
                WHERE c.id = v.sku_id`

            // 已公布配卡：每個品項最多補「追加張數」位，依號碼牌順序
            const promoted: { skuId: number; ticketIds: number[] }[] = []
            if (current.allocatedAt) {
                const returned = await returnedUsersBySku(tx, found.id, skuIds)
                const now = new Date()
                for (const { skuId, add } of items) {
                    const waiting = await backfillCandidates(tx, found.id, skuId, add, returned.get(skuId) ?? [])
                    if (waiting.length === 0) continue
                    const ids = waiting.map((t) => t.id)
                    await tx.orderCardTicket.updateMany({ where: { id: { in: ids } }, data: { isAllocated: true, allocatedAt: now } })
                    promoted.push({ skuId, ticketIds: ids })
                }
            }

            await tx.auditLog.create({
                data: {
                    boxId: found.id,
                    actorUserId: auth.user.id,
                    actionType: 'PULLED_QTY_ADD',
                    beforeVal: { pulledQty: Object.fromEntries(before) },
                    afterVal: { add: Object.fromEntries(items.map((i) => [i.skuId, i.add])), promoted },
                    ticketIds: promoted.flatMap((p) => p.ticketIds),
                },
            })
            return { promotedCount: promoted.reduce((sum, p) => sum + p.ticketIds.length, 0), published: !!current.allocatedAt }
        }, { timeout: 20000 })

        revalidateBox(code)
        const added = items.reduce((sum, i) => sum + i.add, 0)
        return NextResponse.json({
            success: true,
            message:
                `已追加 ${items.length} 項、共 ${added} 張。` +
                (result.published
                    ? `\n補給排隊的群友 ${result.promotedCount} 張，剩卡增加 ${added - result.promotedCount} 張。`
                    : ''),
        })
    } catch (error) {
        if (error instanceof BoxConflict) {
            return NextResponse.json({ success: false, error: error.message }, { status: error.status })
        }
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}
