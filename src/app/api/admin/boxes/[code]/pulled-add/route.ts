import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireAdmin } from '@/lib/current-user'
import { revalidateBox } from '@/lib/catalog'
import { BoxConflict, lockBox } from '@/lib/box-lock'
import { returnedUsersBySku } from '@/lib/leftover'
import { serverErrorMessage } from '@/lib/api-error'

// 追加開盒：同一個卡盒再開一盒（或多盒），只填「這次新開出幾張」，由伺服器加到原本的開出張數上
// body: { items: [{ skuId, add }], backfill: boolean }
// - 原本的開出張數、配卡紀錄都不會被改動；操作紀錄記下每個品項追加的張數（PULLED_QTY_ADD）
// - 已公布配卡時，backfill = true：新開出的卡先依號碼牌補給「還在排隊、沒配到」的群友
//   （規則與退卡遞補相同：還沒結帳、沒退過這張卡），剩下的才變剩卡；false：全部變剩卡
// - 還沒公布配卡：只加張數，公布時會依號碼牌分配

const MAX_ADD = 999

export async function POST(request: Request, { params }: { params: Promise<{ code: string }> }) {
    try {
        const auth = await requireAdmin()
        if ('error' in auth) return auth.error

        const body = await request.json().catch(() => ({}))
        if (!Array.isArray(body?.items) || typeof body?.backfill !== 'boolean') {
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

            // 原本的張數 + 追加（原本沒填當成 0）
            for (const { skuId, add } of items) {
                await tx.$executeRaw`UPDATE card_skus SET pulled_qty = COALESCE(pulled_qty, 0) + ${add} WHERE id = ${skuId}`
            }

            // 已公布配卡且選擇補給排隊：每個品項最多補「追加張數」位，依號碼牌順序
            const promoted: { skuId: number; ticketIds: number[] }[] = []
            if (body.backfill && current.allocatedAt) {
                const returned = await returnedUsersBySku(tx, found.id, skuIds)
                const now = new Date()
                for (const { skuId, add } of items) {
                    const excluded = [...(returned.get(skuId) ?? [])]
                    const waiting = await tx.orderCardTicket.findMany({
                        where: {
                            skuId,
                            status: 'ACTIVE',
                            isAllocated: false,
                            order: { boxId: found.id, checkedOutAt: null, ...(excluded.length ? { userId: { notIn: excluded } } : {}) },
                        },
                        orderBy: [{ ticketNo: 'asc' }, { id: 'asc' }],
                        take: add,
                        select: { id: true },
                    })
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
                    afterVal: { add: Object.fromEntries(items.map((i) => [i.skuId, i.add])), backfill: body.backfill, promoted },
                    ticketIds: promoted.flatMap((p) => p.ticketIds),
                },
            })
            return { promotedCount: promoted.reduce((sum, p) => sum + p.ticketIds.length, 0), published: !!current.allocatedAt }
        })

        revalidateBox(code)
        const added = items.reduce((sum, i) => sum + i.add, 0)
        return NextResponse.json({
            success: true,
            message:
                `已追加 ${items.length} 項、共 ${added} 張。` +
                (result.published
                    ? body.backfill
                        ? `\n補給排隊的群友 ${result.promotedCount} 張，剩卡增加 ${added - result.promotedCount} 張。`
                        : `\n全部變成剩卡（${added} 張）。`
                    : ''),
        })
    } catch (error) {
        if (error instanceof BoxConflict) {
            return NextResponse.json({ success: false, error: error.message }, { status: error.status })
        }
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}
