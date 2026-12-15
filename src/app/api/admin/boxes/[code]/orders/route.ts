import { getCurrentShopId, shopSaleWhere, userNameSelect } from '@/lib/core/shop'
import { NextResponse } from 'next/server'
import { prisma } from '@/lib/core/prisma'
import { requireStaff } from '@/lib/core/current-user'
import { cardName, memberDisplayName } from '@/lib/box/display-name'
import { serverErrorMessage } from '@/lib/core/api-error'

// 後台訂購明細（配卡前）/ 分卡清單（公布配卡後）共用
// 每位會員依號碼牌分區；同一個號碼牌底下，同一張卡（同稀有度、同配卡結果）合併成「× 張數」
// 號碼牌只屬於一位會員，所以用號碼牌就能查到人，不需要另外依卡分組

type Item = {
    skuId: number
    cardNumber: string
    name: string // 顯示名稱：有中文名用中文名，沒有用日文名
    nameJp: string // 日文官方卡名
    rarity: string
    qty: number
    // ordered：配卡前；got / missed：公布後配到 / 沒配到
    state: 'ordered' | 'got' | 'missed'
    cancelIds: number[] // 管理員可取消的明細（未配到的），排在後面的在前
    pending: number // 退卡審核中的張數
}
type TicketGroup = { ticketNo: number; isAddon: boolean; items: Item[] }
type Member = {
    id: string
    name: string
    qty: number
    gotQty: number
    missedQty: number
    pending: number
    checkedOut: boolean
    tickets: TicketGroup[]
}

export async function GET(_request: Request, { params }: { params: Promise<{ code: string }> }) {
    try {
        const auth = await requireStaff()
        if ('error' in auth) return auth.error

        const { code } = await params
        // 這盒的販售（目前一盒一次販售）；box.id = 販售 id
        const sale = await prisma.sale.findFirst({
            where: await shopSaleWhere(code),
            select: {
                id: true,
                status: true,
                closeAt: true,
                allocatedAt: true,
                pricesLockedAt: true,
                leftoverClosedAt: true,
                box: { select: { code: true, name: true } },
            },
        })
        const box = sale && { ...sale, code: sale.box.code, name: sale.box.name }
        if (!box) {
            return NextResponse.json({ success: false, error: '找不到此卡盒' }, { status: 404 })
        }
        const published = !!box.allocatedAt

        const tickets = await prisma.orderCardTicket.findMany({
            where: { status: 'ACTIVE', order: { saleId: box.id } },
            orderBy: [{ ticketNo: 'asc' }, { id: 'asc' }],
            select: {
                id: true,
                ticketNo: true,
                isAllocated: true,
                returnRequestedAt: true,
                createdAt: true,
                sku: { select: { id: true, rarity: true, card: { select: { cardNumber: true, name: true, nameZh: true } } } },
                order: {
                    select: {
                        userId: true,
                        checkedOutAt: true,
                        user: { select: userNameSelect(await getCurrentShopId()) },
                    },
                },
            },
        })

        const members = new Map<string, Member>()
        for (const t of tickets) {
            const { userId, user, checkedOutAt } = t.order
            const m: Member = members.get(userId) ?? {
                id: userId,
                name: memberDisplayName(user),
                qty: 0,
                gotQty: 0,
                missedQty: 0,
                pending: 0,
                checkedOut: !!checkedOutAt,
                tickets: [],
            }
            // tickets 已依號碼牌排序，同號碼牌一定相鄰
            let g = m.tickets[m.tickets.length - 1]
            if (!g || g.ticketNo !== t.ticketNo) {
                g = { ticketNo: t.ticketNo, isAddon: !!box.closeAt && t.createdAt > box.closeAt, items: [] }
                m.tickets.push(g)
            }
            const state: Item['state'] = !published ? 'ordered' : t.isAllocated ? 'got' : 'missed'
            let item = g.items.find((i) => i.skuId === t.sku.id && i.state === state)
            if (!item) {
                item = {
                    skuId: t.sku.id,
                    cardNumber: t.sku.card.cardNumber,
                    name: cardName(t.sku.card),
                    nameJp: t.sku.card.name,
                    rarity: t.sku.rarity,
                    qty: 0,
                    state,
                    cancelIds: [],
                    pending: 0,
                }
                g.items.push(item)
            }
            item.qty++
            if (!t.isAllocated) item.cancelIds.unshift(t.id)
            if (t.returnRequestedAt) {
                item.pending++
                m.pending++
            }
            m.qty++
            if (state === 'got') m.gotQty++
            if (state === 'missed') m.missedQty++
            members.set(userId, m)
        }

        const stateOrder = { ordered: 0, got: 0, missed: 1 }
        for (const m of members.values()) {
            for (const g of m.tickets) {
                g.items.sort(
                    (a, b) =>
                        stateOrder[a.state] - stateOrder[b.state] ||
                        a.cardNumber.localeCompare(b.cardNumber) ||
                        a.skuId - b.skuId
                )
            }
        }

        return NextResponse.json({
            success: true,
            box: {
                code: box.code,
                name: box.name,
                status: box.status,
                allocatedAt: box.allocatedAt,
                pricesLockedAt: box.pricesLockedAt,
                leftoverClosedAt: box.leftoverClosedAt,
            },
            members: [...members.values()].sort((a, b) => a.name.localeCompare(b.name)),
        })
    } catch (error: any) {
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}
