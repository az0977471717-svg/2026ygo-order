import { randomBytes } from 'crypto'
import { prisma } from '@/lib/prisma'
import { cardName, displayName } from '@/lib/display-name'
import { rarityRank } from '@/lib/rarity'

// 分卡分組連結共用（只在伺服器端使用）
// - 開盒當天 4~5 個人一起分卡：管理員把有配到卡的群友切成幾組，每組一個免登入的唯讀連結
// - 群友依分卡清單的順序（名稱）編號 #1、#2…，與後台分卡清單上的編號相同；每組是連續的編號範圍，張數盡量平均
// - 每位群友的卡依卡號排序（照桌上卡號排列拿卡），同一張卡合併成「× 張數」

export const MAX_PICK_GROUPS = 10

export type PickItem = { cardNumber: string; name: string; rarity: string; qty: number; pending: number }
export type PickMember = { id: string; no: number; name: string; qty: number; items: PickItem[] }

// 這盒配到卡的群友（依名稱排序並編號），每位的卡依卡號排序
export async function loadPickMembers(boxId: number): Promise<PickMember[]> {
    const tickets = await prisma.orderCardTicket.findMany({
        where: { status: 'ACTIVE', isAllocated: true, order: { boxId } },
        select: {
            returnRequestedAt: true,
            sku: { select: { id: true, rarity: true, card: { select: { cardNumber: true, name: true, nameZh: true } } } },
            order: { select: { userId: true, user: { select: { groupNickname: true, lineDisplayName: true } } } },
        },
    })
    const members = new Map<string, Omit<PickMember, 'no'> & { bySku: Map<number, PickItem> }>()
    for (const t of tickets) {
        const { userId, user } = t.order
        let m = members.get(userId)
        if (!m) {
            m = { id: userId, name: displayName(user), qty: 0, items: [], bySku: new Map() }
            members.set(userId, m)
        }
        let item = m.bySku.get(t.sku.id)
        if (!item) {
            item = { cardNumber: t.sku.card.cardNumber, name: cardName(t.sku.card), rarity: t.sku.rarity, qty: 0, pending: 0 }
            m.bySku.set(t.sku.id, item)
            m.items.push(item)
        }
        item.qty++
        if (t.returnRequestedAt) item.pending++
        m.qty++
    }
    // 排序與後台分卡清單（/api/admin/boxes/[code]/orders）相同：依名稱
    return [...members.values()]
        .sort((a, b) => a.name.localeCompare(b.name))
        .map(({ bySku: _bySku, ...m }, i) => ({
            ...m,
            no: i + 1,
            items: m.items.sort(
                (a, b) => a.cardNumber.localeCompare(b.cardNumber) || rarityRank(a.rarity) - rarityRank(b.rarity)
            ),
        }))
}

// 依編號順序切成 groupCount 組連續範圍，每組張數盡量接近平均（每組至少一位群友）
export function splitIntoGroups<T extends { qty: number }>(members: T[], groupCount: number): T[][] {
    const n = Math.min(groupCount, members.length)
    if (n <= 0) return []
    const total = members.reduce((sum, m) => sum + m.qty, 0)
    const groups: T[][] = []
    let start = 0
    let acc = 0
    for (let g = 1; g <= n; g++) {
        if (g === n) {
            groups.push(members.slice(start))
            break
        }
        const target = (total * g) / n
        let end = start + 1 // 至少一位
        acc += members[start].qty
        // 還要留給後面每組至少一位
        while (end < members.length - (n - g) && Math.abs(acc + members[end].qty - target) <= Math.abs(acc - target)) {
            acc += members[end].qty
            end++
        }
        groups.push(members.slice(start, end))
        start = end
    }
    return groups
}

// 連結有效到產生當天的 23:59:59（台灣時間）
export function endOfTaipeiDay(now: Date = new Date()) {
    const taipei = new Date(now.getTime() + 8 * 60 * 60 * 1000)
    const ymd = taipei.toISOString().slice(0, 10)
    return new Date(`${ymd}T23:59:59.999+08:00`)
}

export const newPickToken = () => randomBytes(18).toString('base64url')
