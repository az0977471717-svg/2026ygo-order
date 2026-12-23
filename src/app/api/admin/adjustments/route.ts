import { getCurrentShopId, userNameSelect } from '@/lib/core/shop'
import { NextResponse } from 'next/server'
import { Prisma } from '@/generated/prisma/client'
import { prisma } from '@/lib/core/prisma'
import { requireStaff } from '@/lib/core/current-user'
import { isAdmin } from '@/lib/core/roles'
import { MAX_PRICE } from '@/lib/order/bill'
import { memberDisplayName } from '@/lib/box/display-name'
import { serverErrorMessage } from '@/lib/core/api-error'
import { PLAYER_CONFIRM_NOTE } from '@/lib/order/adjustments'

// 調整帳（退款 / 補收）
// - GET ?status=OPEN|CLOSED&box=CODE：清單
//   · OPEN：全部未結清（最新在前）
//   · CLOSED：已結清紀錄，依結清時間新到舊，一次 PAGE_SIZE 筆；可再加篩選
//     q=玩家名稱（群組暱稱或 LINE 名稱，部分符合）、dir=REFUND|CHARGE、month=YYYY-MM（結清月份，台灣時間）、
//     cursor=上一頁最後一筆的 id（載入更多）；回傳 nextCursor（沒有更多時為 null）
// - POST：新增手動調整  body: { boxCode, userId, direction: 'REFUND' | 'CHARGE', amount（正整數）, reason }
//   REFUND = 退給玩家（我們欠玩家），CHARGE = 玩家要補繳（玩家欠我們）

const PAGE_SIZE = 50

// YYYY-MM（台灣時間）→ 該月的起訖時間
function monthRange(month: string | null) {
    const m = month?.match(/^(\d{4})-(\d{2})$/)
    if (!m) return null
    const y = Number(m[1])
    const mo = Number(m[2])
    if (mo < 1 || mo > 12) return null
    const pad = (n: number) => String(n).padStart(2, '0')
    const next = mo === 12 ? `${y + 1}-01` : `${y}-${pad(mo + 1)}`
    return { gte: new Date(`${y}-${pad(mo)}-01T00:00:00+08:00`), lt: new Date(`${next}-01T00:00:00+08:00`) }
}

export async function GET(request: Request) {
    try {
        const auth = await requireStaff()
        if ('error' in auth) return auth.error

        const url = new URL(request.url)
        const sp = url.searchParams
        const status = sp.get('status') === 'CLOSED' ? 'CLOSED' : 'OPEN'
        const boxCode = sp.get('box')
        const closed = status === 'CLOSED'

        const shopId = await getCurrentShopId()
        const where: Prisma.OrderAdjustmentWhereInput = { status }
        // 助手看不到整盒預購的退款／補收（金額會透露專屬價，lib/box-preorder/private）
        const orderWhere: Prisma.OrderWhereInput = { sale: { box: boxCode ? { shopId, code: boxCode } : { shopId }, ...(isAdmin(auth.user) ? {} : { kind: { not: 'BOX_PREORDER' } }) } }
        if (closed) {
            const q = sp.get('q')?.trim()
            if (q) {
                orderWhere.user = {
                    OR: [
                        { memberships: { some: { shopId, groupNickname: { contains: q, mode: 'insensitive' } } } },
                        { lineDisplayName: { contains: q, mode: 'insensitive' } },
                    ],
                }
            }
            const dir = sp.get('dir')
            if (dir === 'REFUND') where.amount = { lt: 0 }
            if (dir === 'CHARGE') where.amount = { gt: 0 }
            const range = monthRange(sp.get('month'))
            if (range) where.closedAt = range
        }
        where.order = orderWhere

        const cursor = Number(sp.get('cursor'))
        const rows = await prisma.orderAdjustment.findMany({
            where,
            orderBy: closed ? [{ closedAt: 'desc' }, { id: 'desc' }] : { createdAt: 'desc' },
            ...(closed ? { take: PAGE_SIZE + 1 } : {}),
            ...(closed && Number.isInteger(cursor) && cursor > 0 ? { cursor: { id: cursor }, skip: 1 } : {}),
            select: {
                id: true,
                amount: true,
                reason: true,
                source: true,
                status: true,
                createdAt: true,
                closedAt: true,
                closedBy: true,
                closeNote: true,
                order: {
                    select: {
                        userId: true,
                        sale: { select: { box: { select: { code: true, name: true } } } },
                        user: { select: userNameSelect(shopId) },
                    },
                },
            },
        })

        // 多抓一筆判斷還有沒有下一頁
        const hasMore = closed && rows.length > PAGE_SIZE
        const page = hasMore ? rows.slice(0, PAGE_SIZE) : rows

        // 誰結清的：玩家自己在「我的訂單」按「已收到」，或哪位管理員
        // （管理員也可能在團裡訂卡，結清自己的退款時 closedBy 也是訂單本人，所以要再看結清備註）
        const closerIds = [...new Set(page.map((r) => r.closedBy).filter((id): id is string => !!id))]
        const closers =
            closerIds.length > 0
                ? await prisma.user.findMany({
                      where: { id: { in: closerIds } },
                      select: { id: true, ...userNameSelect(shopId) },
                  })
                : []
        const closerName = new Map(closers.map((u) => [u.id, memberDisplayName(u)]))

        return NextResponse.json({
            success: true,
            adjustments: page.map(({ order, closedBy, ...a }) => ({
                ...a,
                userId: order.userId,
                userName: memberDisplayName(order.user),
                boxCode: order.sale.box.code,
                boxName: order.sale.box.name,
                closedBySelf: !!closedBy && closedBy === order.userId && a.closeNote === PLAYER_CONFIRM_NOTE,
                closedByName: closedBy ? (closerName.get(closedBy) ?? null) : null,
            })),
            nextCursor: hasMore ? page[page.length - 1].id : null,
        })
    } catch (error) {
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}

export async function POST(request: Request) {
    try {
        const auth = await requireStaff()
        if ('error' in auth) return auth.error

        const body = await request.json().catch(() => ({}))
        const amount = Number(body?.amount)
        const reason = typeof body?.reason === 'string' ? body.reason.trim() : ''
        if (body?.direction !== 'REFUND' && body?.direction !== 'CHARGE') {
            return NextResponse.json({ success: false, error: '請選擇退款或補收' }, { status: 400 })
        }
        if (!Number.isInteger(amount) || amount <= 0 || amount > MAX_PRICE) {
            return NextResponse.json({ success: false, error: '金額需為正整數' }, { status: 400 })
        }
        if (!reason || reason.length > 200) {
            return NextResponse.json({ success: false, error: '請填寫原因（限 200 字），會顯示給玩家' }, { status: 400 })
        }

        // 掛在哪一種販售的訂單：單卡預購（預設）或整盒預購；整盒預購的金額含專屬價，只有管理員能開
        const saleKind = body?.saleKind === undefined ? 'PREORDER' : body.saleKind
        if (saleKind !== 'PREORDER' && saleKind !== 'BOX_PREORDER') {
            return NextResponse.json({ success: false, error: '參數錯誤' }, { status: 400 })
        }
        if (saleKind === 'BOX_PREORDER' && !isAdmin(auth.user)) {
            return NextResponse.json({ success: false, error: '整盒預購的退款／補收請找管理員處理' }, { status: 403 })
        }
        const order = await prisma.order.findFirst({
            where: { sale: { kind: saleKind, box: { shopId: auth.user.shopId, code: String(body?.boxCode ?? '') } }, userId: String(body?.userId ?? '') },
            select: { id: true, saleId: true, userId: true, sale: { select: { boxId: true } } },
        })
        if (!order) {
            return NextResponse.json({ success: false, error: '這位玩家在此卡盒沒有訂單' }, { status: 404 })
        }

        const signed = body.direction === 'REFUND' ? -amount : amount
        const created = await prisma.orderAdjustment.create({
            data: { orderId: order.id, amount: signed, reason, source: 'MANUAL', createdBy: auth.user.id },
            select: { id: true },
        })
        await prisma.auditLog.create({
            data: {
                shopId: await getCurrentShopId(),
                boxId: order.sale.boxId,
                saleId: order.saleId,
                actorUserId: auth.user.id,
                targetUserId: order.userId,
                actionType: 'ADJUSTMENT_CREATE',
                afterVal: { id: created.id, amount: signed, reason },
            },
        })

        return NextResponse.json({ success: true, message: '已新增調整' })
    } catch (error) {
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}
