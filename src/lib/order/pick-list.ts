import 'server-only'

import { randomBytes } from 'crypto'
import { prisma } from '@/lib/core/prisma'
import { cardName, memberDisplayName } from '@/lib/box/display-name'
import { getCurrentShopId, userNameSelect } from '@/lib/core/shop'
import { rarityRank } from '@/lib/box/rarity'

// 分卡分組連結共用（只在伺服器端使用）
// - 開盒當天 4~5 個人一起分卡：管理員把有配到卡的群友切成幾組，每組一個免登入的唯讀連結
// - 產生連結時把群友依名稱編號 #1、#2…（與後台分卡清單相同），依人數平均切成連續範圍；之後編號固定不變
// - 每組連結只列「產生連結時就已經配到」的卡（依配到的時間 allocated_at）；之後才配到的卡（買剩卡、管理員代加、退卡遞補）
//   一律列在「後來加的」，等各組分完最後再拿：
//   · 原本就在某組的人：沿用原本的編號
//   · 新的人：接在最後一號之後，依購買順序編號
// - 每位群友的卡依卡號排序（照桌上卡號排列拿卡），同一張卡合併成「× 張數」

export const MAX_PICK_GROUPS = 10

export type PickItem = { cardNumber: string; name: string; rarity: string; qty: number; pending: number }
export type PickMember = { id: string; no: number; name: string; qty: number; items: PickItem[] }

type Ticket = {
    userId: string
    name: string
    allocatedAt: Date // 配到的時間（舊資料沒有記錄時用下單時間）
    skuId: number
    cardNumber: string
    cardName: string
    rarity: string
    pending: boolean
}

// 這盒目前配到的卡（一張一筆）
async function loadAllocated(saleId: number): Promise<Ticket[]> {
    const shopId = await getCurrentShopId()
    const rows = await prisma.orderCardTicket.findMany({
        where: { status: 'ACTIVE', isAllocated: true, order: { saleId } },
        orderBy: { id: 'asc' },
        select: {
            createdAt: true,
            allocatedAt: true,
            returnRequestedAt: true,
            sku: { select: { id: true, rarity: true, card: { select: { cardNumber: true, name: true, nameZh: true } } } },
            order: { select: { userId: true, user: { select: userNameSelect(shopId) } } },
        },
    })
    return rows.map((t) => ({
        userId: t.order.userId,
        name: memberDisplayName(t.order.user),
        allocatedAt: t.allocatedAt ?? t.createdAt,
        skuId: t.sku.id,
        cardNumber: t.sku.card.cardNumber,
        cardName: cardName(t.sku.card),
        rarity: t.sku.rarity,
        pending: !!t.returnRequestedAt,
    }))
}

// 依群友合併：同一張卡合併成 × 張數、依卡號排序；回傳順序 = 群友第一次出現的順序
function byMember(tickets: Ticket[]): Omit<PickMember, 'no'>[] {
    const members = new Map<string, Omit<PickMember, 'no'> & { bySku: Map<number, PickItem> }>()
    for (const t of tickets) {
        let m = members.get(t.userId)
        if (!m) {
            m = { id: t.userId, name: t.name, qty: 0, items: [], bySku: new Map() }
            members.set(t.userId, m)
        }
        let item = m.bySku.get(t.skuId)
        if (!item) {
            item = { cardNumber: t.cardNumber, name: t.cardName, rarity: t.rarity, qty: 0, pending: 0 }
            m.bySku.set(t.skuId, item)
            m.items.push(item)
        }
        item.qty++
        if (t.pending) item.pending++
        m.qty++
    }
    return [...members.values()].map(({ bySku: _bySku, ...m }) => ({
        ...m,
        items: m.items.sort((a, b) => a.cardNumber.localeCompare(b.cardNumber) || rarityRank(a.rarity) - rarityRank(b.rarity)),
    }))
}

// 產生連結用：目前配到卡的群友，依名稱排序並編號（與後台分卡清單 /api/admin/boxes/[code]/orders 的排序相同）
export async function loadPickMembers(saleId: number): Promise<PickMember[]> {
    return byMember(await loadAllocated(saleId))
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((m, i) => ({ ...m, no: i + 1 }))
}

// 依人數平均切成 groupCount 組連續範圍（前面幾組多一位），每組至少一位
export function splitIntoGroups<T>(members: T[], groupCount: number): T[][] {
    const n = Math.min(groupCount, members.length)
    const groups: T[][] = []
    let start = 0
    for (let g = 0; g < n; g++) {
        const size = Math.floor(members.length / n) + (g < members.length % n ? 1 : 0)
        groups.push(members.slice(start, start + size))
        start += size
    }
    return groups
}

type LinkRow = { memberIds: string[]; firstNo: number; createdAt: Date }

// 分組後的現況：每組連結要顯示的群友，與「後來加的」
// links：同一盒目前的連結（同一次產生，createdAt 相同）
export async function loadPickState(saleId: number, links: LinkRow[]) {
    const tickets = await loadAllocated(saleId)
    const generatedAt = links[0]?.createdAt ?? new Date(0)
    const numberOf = new Map<string, number>()
    for (const l of links) l.memberIds.forEach((id, i) => numberOf.set(id, l.firstNo + i))

    // 產生連結時就已經配到、且在某一組的卡 → 該組；其餘 → 後來加的
    const inGroup = (t: Ticket) => numberOf.has(t.userId) && t.allocatedAt <= generatedAt
    const grouped = byMember(tickets.filter(inGroup))
    const groupedById = new Map(grouped.map((m) => [m.id, m]))

    // 新的人依第一次購買的順序接在最後一號之後（tickets 依 id 排序 = 購買順序）
    let nextNo = Math.max(0, ...numberOf.values()) + 1
    const late = byMember(tickets.filter((t) => !inGroup(t))).map((m) => {
        if (!numberOf.has(m.id)) numberOf.set(m.id, nextNo++)
        return { ...m, no: numberOf.get(m.id)!, isNew: !links.some((l) => l.memberIds.includes(m.id)) }
    })

    const groupMembers = (link: LinkRow): PickMember[] =>
        link.memberIds
            .map((id, i) => {
                const m = groupedById.get(id)
                return m ? { ...m, no: link.firstNo + i } : null
            })
            .filter((m): m is PickMember => !!m)

    return { numberOf, late, groupMembers }
}

// 連結有效到產生當天的 23:59:59（台灣時間）
export function endOfTaipeiDay(now: Date = new Date()) {
    const taipei = new Date(now.getTime() + 8 * 60 * 60 * 1000)
    const ymd = taipei.toISOString().slice(0, 10)
    return new Date(`${ymd}T23:59:59.999+08:00`)
}

export const newPickToken = () => randomBytes(18).toString('base64url')
