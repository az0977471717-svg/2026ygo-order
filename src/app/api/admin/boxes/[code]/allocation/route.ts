import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireAdmin } from '@/lib/current-user'
import { revalidateBox } from '@/lib/catalog'

const MAX_PULLED = 999

// 儲存開盒實際開出張數（可多次儲存，公布前都能修改）
// body: { items: [{ skuId: number, pulledQty: number | null }] }
export async function PUT(request: Request, { params }: { params: Promise<{ code: string }> }) {
    try {
        const auth = await requireAdmin()
        if ('error' in auth) return auth.error

        const { code } = await params
        const body = await request.json()
        if (!Array.isArray(body?.items)) {
            return NextResponse.json({ success: false, error: '缺少 items' }, { status: 400 })
        }

        const items: { skuId: number; pulledQty: number | null }[] = []
        for (const item of body.items) {
            const skuId = Number(item?.skuId)
            const pulledQty = item?.pulledQty === null ? null : Number(item?.pulledQty)
            if (
                !Number.isInteger(skuId) ||
                (pulledQty !== null && (!Number.isInteger(pulledQty) || pulledQty < 0 || pulledQty > MAX_PULLED))
            ) {
                return NextResponse.json(
                    { success: false, error: `開出張數需為 0 ~ ${MAX_PULLED} 的整數` },
                    { status: 400 }
                )
            }
            items.push({ skuId, pulledQty })
        }

        const box = await prisma.box.findUnique({ where: { code } })
        if (!box) {
            return NextResponse.json({ success: false, error: '找不到此卡盒' }, { status: 404 })
        }
        if (box.status === 'ARCHIVED') {
            return NextResponse.json({ success: false, error: '此卡盒已封存，無法修改配卡，請先重新開團' }, { status: 409 })
        }

        const skuIds = [...new Set(items.map((i) => i.skuId))]
        const validCount = await prisma.cardSku.count({ where: { id: { in: skuIds }, card: { boxId: box.id } } })
        if (validCount !== skuIds.length) {
            return NextResponse.json({ success: false, error: '包含不屬於此卡盒的品項' }, { status: 400 })
        }

        // 同一個張數的品項合併成一次 updateMany，品項很多時也只需要少數幾次查詢
        const byQty = new Map<number | null, number[]>()
        for (const { skuId, pulledQty } of items) {
            byQty.set(pulledQty, [...(byQty.get(pulledQty) ?? []), skuId])
        }
        await prisma.$transaction(
            [...byQty].map(([pulledQty, ids]) =>
                prisma.cardSku.updateMany({ where: { id: { in: ids } }, data: { pulledQty } })
            )
        )

        return NextResponse.json({ success: true })
    } catch (error: any) {
        return NextResponse.json({ success: false, error: error.message }, { status: 500 })
    }
}

// 公布配卡結果：每個品項依號碼牌由小到大（同號碼牌再依明細 id），前「開出張數」張標記為已配到，其餘為未配到
// 可重複公布（例如發現張數填錯），每次都會依目前的開出張數重新計算
export async function POST(request: Request, { params }: { params: Promise<{ code: string }> }) {
    try {
        const auth = await requireAdmin()
        if ('error' in auth) return auth.error

        const { code } = await params
        const box = await prisma.box.findUnique({
            where: { code },
            include: {
                cards: {
                    include: {
                        skus: {
                            include: {
                                tickets: { where: { status: 'ACTIVE' }, orderBy: [{ ticketNo: 'asc' }, { id: 'asc' }], select: { id: true } },
                            },
                        },
                    },
                },
            },
        })
        if (!box) {
            return NextResponse.json({ success: false, error: '找不到此卡盒' }, { status: 404 })
        }
        // 公布會把狀態改成配卡中，封存的卡盒不能公布（否則等於偷偷重新開團）
        if (box.status === 'ARCHIVED') {
            return NextResponse.json({ success: false, error: '此卡盒已封存，無法修改配卡，請先重新開團' }, { status: 409 })
        }
        if (new Date() <= box.closeAt) {
            return NextResponse.json({ success: false, error: '尚未截單，無法公布配卡結果' }, { status: 409 })
        }
        // 已有玩家結帳時，重新計算可能改到已結帳的卡，因此不允許重新公布
        const checkedOut = await prisma.order.count({ where: { boxId: box.id, checkedOutAt: { not: null } } })
        if (checkedOut > 0) {
            return NextResponse.json(
                { success: false, error: `已有 ${checkedOut} 位玩家結帳，無法重新公布配卡結果` },
                { status: 409 }
            )
        }

        const winnerIds: number[] = []
        const missing: string[] = []
        let demand = 0
        for (const card of box.cards) {
            for (const sku of card.skus) {
                if (sku.tickets.length === 0) continue
                demand += sku.tickets.length
                if (sku.pulledQty === null) {
                    missing.push(`${card.cardNumber} ${sku.rarity}`)
                    continue
                }
                winnerIds.push(...sku.tickets.slice(0, sku.pulledQty).map((t) => t.id))
            }
        }
        if (missing.length > 0) {
            return NextResponse.json(
                { success: false, error: `以下有人預購的品項尚未填開出張數：${missing.join('、')}` },
                { status: 400 }
            )
        }

        const now = new Date()
        // 先把整盒的有效號碼牌設為未配到，再把配到的設為已配到；status 改為 ALLOCATING 後玩家無法再下單或取消
        await prisma.$transaction([
            prisma.orderCardTicket.updateMany({
                where: { status: 'ACTIVE', order: { boxId: box.id } },
                data: { isAllocated: false },
            }),
            prisma.orderCardTicket.updateMany({ where: { id: { in: winnerIds } }, data: { isAllocated: true } }),
            prisma.box.update({ where: { id: box.id }, data: { status: 'ALLOCATING', allocatedAt: now } }),
            prisma.auditLog.create({
                data: {
                    boxId: box.id,
                    actorUserId: auth.user.id,
                    actionType: 'ALLOCATION_PUBLISH',
                    beforeVal: { status: box.status, allocatedAt: box.allocatedAt },
                    afterVal: { status: 'ALLOCATING', allocatedAt: now, demand, allocated: winnerIds.length },
                    ticketIds: winnerIds,
                },
            }),
        ])

        // 卡盒狀態變成配卡中（剩卡加購），清除大廳與卡盒頁快取
        revalidateBox(box.code)
        return NextResponse.json({
            success: true,
            message: `配卡結果已公布：預購 ${demand} 張，配到 ${winnerIds.length} 張，未配到 ${demand - winnerIds.length} 張`,
        })
    } catch (error: any) {
        return NextResponse.json({ success: false, error: error.message }, { status: 500 })
    }
}
