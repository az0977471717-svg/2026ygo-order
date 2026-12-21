import 'server-only'

import { prisma } from '@/lib/core/prisma'
import { memberDisplayName } from '@/lib/box/display-name'
import type { Prisma } from '@/generated/prisma/client'
import { KEEP_ACTIONS, expiringRange, retentionDays } from './retention'
import { pastStaffRole, roleAt, toRoleChange, type RoleChange } from './role-history'
import {
    CATEGORY_LABELS,
    SYSTEM_ACTOR,
    actionCategory,
    actionLabel,
    actionTypesFor,
    playerActionTypesFor,
    summarize,
    type AuditCategory,
} from './actions'

// 後台「操作紀錄」查詢：頁面列表（/api/admin/logs）與下載 CSV（/api/admin/logs/export）共用
// 篩選：卡盒（id，或 'none' = 跟卡盒無關的紀錄）、操作人、群友、分類、是否包含群友自己的操作
// 群友（member）：這位會員自己做的、或別人對他做的（下單、取消、退卡、結帳、代為退卡…）；選了群友一定包含群友的操作
// 每筆附上中文動作、操作人名稱與角色、對象名稱、卡盒、摘要

export type LogFilters = {
    box: number | 'none' | null
    actor: string | null
    member: string | null
    category: AuditCategory | null
    includePlayer: boolean
}

export function parseLogFilters(params: URLSearchParams): LogFilters {
    const box = params.get('box')
    const category = params.get('category')
    return {
        box: box === 'none' ? 'none' : box && /^\d+$/.test(box) ? Number(box) : null,
        actor: params.get('actor') || null,
        member: params.get('member') || null,
        category: category && category in CATEGORY_LABELS ? (category as AuditCategory) : null,
        includePlayer: params.get('players') === '1',
    }
}

export function logWhere(shopId: string, f: LogFilters): Prisma.AuditLogWhereInput {
    const includePlayer = f.includePlayer || f.member !== null
    return {
        shopId,
        ...(f.box === 'none' ? { boxId: null } : f.box !== null ? { boxId: f.box } : {}),
        ...(f.actor ? { actorUserId: f.actor } : {}),
        ...(f.member ? { AND: [{ OR: [{ actorUserId: f.member }, { targetUserId: f.member }] }] } : {}),
        // 全部分類且包含群友操作時不篩動作類型（連未知的舊類型也列出）
        // 不含群友操作時：後台代做的群友類操作（byAdmin，例如助手代加剩卡、後台取消）仍列出
        ...(f.category === null && includePlayer
            ? {}
            : includePlayer
              ? { actionType: { in: actionTypesFor(f.category, true) } }
              : {
                    OR: [
                        { actionType: { in: actionTypesFor(f.category, false) } },
                        { actionType: { in: playerActionTypesFor(f.category) }, afterVal: { path: ['byAdmin'], equals: true } },
                    ],
                }),
    }
}

export type LogRow = {
    id: number
    createdAt: string
    actionType: string
    action: string
    category: string
    actorName: string
    actorRole: string | null
    targetName: string | null
    box: { code: string; name: string } | null
    summary: string
    beforeVal: unknown
    afterVal: unknown
}

type RawLog = Prisma.AuditLogGetPayload<object>

// 這些會員的角色變更紀錄（依時間由舊到新），用來推算操作當時的角色（lib/audit/role-history）
async function roleChangesOf(shopId: string, userIds: string[]): Promise<Map<string, RoleChange[]>> {
    const logs = userIds.length
        ? await prisma.auditLog.findMany({
              where: { shopId, actionType: 'USER_UPDATE', targetUserId: { in: userIds } },
              orderBy: { createdAt: 'asc' },
              select: { targetUserId: true, createdAt: true, beforeVal: true, afterVal: true },
          })
        : []
    const map = new Map<string, RoleChange[]>()
    for (const l of logs) {
        const change = toRoleChange(l.createdAt, l.beforeVal, l.afterVal)
        if (!change || !l.targetUserId) continue
        map.set(l.targetUserId, [...(map.get(l.targetUserId) ?? []), change])
    }
    return map
}

// 把資料庫的紀錄轉成畫面要的格式：一次查齊這批紀錄用到的會員、卡盒、品項
// roleCache：分批處理時（CSV 匯出）帶同一個 Map，查過的操作人角色變更記住，不用每批重查
export async function describeLogs(shopId: string, logs: RawLog[], roleCache?: Map<string, RoleChange[]>): Promise<LogRow[]> {
    const userIds = new Set<string>()
    const skuIds = new Set<number>()
    const boxIds = new Set<number>()
    for (const l of logs) {
        if (l.actorUserId !== SYSTEM_ACTOR) userIds.add(l.actorUserId)
        if (l.targetUserId) userIds.add(l.targetUserId)
        const after = l.afterVal as Record<string, unknown> | null
        if (typeof after?.promotedUserId === 'string') userIds.add(after.promotedUserId)
        // 刪除卡盒（連同訂單）：下過單的群友 id
        const deletedOrders = (l.beforeVal as { orders?: { playerIds?: unknown } } | null)?.orders
        if (l.actionType === 'BOX_DELETE' && Array.isArray(deletedOrders?.playerIds)) for (const id of deletedOrders.playerIds) if (typeof id === 'string') userIds.add(id)
        if (l.skuId !== null) skuIds.add(l.skuId)
        // 單一品項的定價，摘要會顯示品項名稱
        if (l.actionType === 'SKU_PRICE_UPDATE' && after && Object.keys(after).length === 1) {
            const skuId = Number(Object.keys(after)[0])
            if (Number.isInteger(skuId)) skuIds.add(skuId)
        }
        if (l.boxId !== null) boxIds.add(l.boxId)
    }

    const actorIds = [...new Set(logs.map((l) => l.actorUserId))].filter((id) => id !== SYSTEM_ACTOR && !roleCache?.has(id))
    const [users, skus, boxes, roleChanges] = await Promise.all([
        prisma.user.findMany({
            where: { id: { in: [...userIds] } },
            select: { id: true, lineDisplayName: true, memberships: { where: { shopId }, select: { groupNickname: true, role: true } } },
        }),
        prisma.cardSku.findMany({ where: { id: { in: [...skuIds] } }, select: { id: true, rarity: true, card: { select: { cardNumber: true } } } }),
        prisma.box.findMany({ where: { id: { in: [...boxIds] }, shopId }, select: { id: true, code: true, name: true } }),
        roleChangesOf(shopId, actorIds),
    ])
    if (roleCache) {
        // 這批新查的人（沒有角色變更的也記成空的，下一批就不會再查）
        for (const id of actorIds) roleCache.set(id, roleChanges.get(id) ?? [])
    }
    const rolesOf = (id: string) => (roleCache ? roleCache.get(id) : roleChanges.get(id)) ?? []
    const userById = new Map(users.map((u) => [u.id, u]))
    const skuById = new Map(skus.map((s) => [s.id, `${s.card.cardNumber} ${s.rarity}`]))
    const boxById = new Map(boxes.map((b) => [b.id, { code: b.code, name: b.name }]))
    // 會員已被刪除時查不到，顯示「已刪除會員」
    const nameOf = (id: string) => {
        const u = userById.get(id)
        return u ? memberDisplayName(u) : null
    }
    const ctx = { sku: (id: number) => skuById.get(id) ?? null, user: nameOf }

    return logs.map((l) => ({
        id: l.id,
        createdAt: l.createdAt.toISOString(),
        actionType: l.actionType,
        action: actionLabel(l.actionType),
        category: CATEGORY_LABELS[actionCategory(l.actionType)],
        actorName: l.actorUserId === SYSTEM_ACTOR ? '系統' : (nameOf(l.actorUserId) ?? '已刪除會員'),
        // 操作當時的角色（例如前助手改回一般會員後，以前的紀錄仍顯示助手）
        actorRole:
            l.actorUserId === SYSTEM_ACTOR
                ? null
                : roleAt(rolesOf(l.actorUserId), l.createdAt, userById.get(l.actorUserId)?.memberships[0]?.role ?? null),
        targetName: l.targetUserId && l.targetUserId !== l.actorUserId ? (nameOf(l.targetUserId) ?? '已刪除會員') : null,
        box: l.boxId !== null ? (boxById.get(l.boxId) ?? null) : null,
        summary: summarize(l, ctx),
        beforeVal: l.beforeVal,
        afterVal: l.afterVal,
    }))
}

// 篩選選單用：目前的管理員、助手，加上曾經做過後台操作的人（例如已改回一般會員的前助手），與卡盒
export async function logFilterOptions(shopId: string) {
    const [staff, pastActors, boxes] = await Promise.all([
        prisma.shopMember.findMany({ where: { shopId, role: { in: ['ADMIN', 'ASSISTANT'] } }, select: { userId: true } }),
        // 做過後台操作的人：在資料庫分組（GROUP BY），只回傳不重複的 id；
        // 不用 findMany 的 distinct，那會把符合的紀錄全部讀回來再去重複，紀錄越多越慢
        prisma.auditLog.groupBy({
            by: ['actorUserId'],
            where: logWhere(shopId, { box: null, actor: null, member: null, category: null, includePlayer: false }),
        }),
        prisma.box.findMany({ where: { shopId }, orderBy: { releaseDate: 'desc' }, select: { id: true, code: true, name: true } }),
    ])
    // 群友篩選：這家店所有會員（含待審核、停用），依名稱排序
    const allMembers = await prisma.shopMember.findMany({
        where: { shopId },
        select: { userId: true, groupNickname: true, user: { select: { lineDisplayName: true } } },
    })
    const ids = [...new Set([...staff.map((m) => m.userId), ...pastActors.map((l) => l.actorUserId)])].filter((id) => id !== SYSTEM_ACTOR)
    const members = await prisma.shopMember.findMany({
        where: { shopId, userId: { in: ids } },
        select: { userId: true, role: true, groupNickname: true, user: { select: { lineDisplayName: true } } },
    })
    // 目前已不是後台人員的，標示以前當過什麼（例如「曾任助手」）
    const formerIds = members.filter((m) => m.role !== 'ADMIN' && m.role !== 'ASSISTANT').map((m) => m.userId)
    const roleChanges = await roleChangesOf(shopId, formerIds)
    // 管理員、助手排前面，其他（以前的後台人員）排後面
    const rank = (role: string) => (role === 'ADMIN' ? 0 : role === 'ASSISTANT' ? 1 : 2)
    return {
        actors: members
            .sort((a, b) => rank(a.role) - rank(b.role))
            .map((m) => ({
                id: m.userId,
                name: m.groupNickname || m.user.lineDisplayName,
                role: m.role,
                pastRole: roleChanges.has(m.userId) ? pastStaffRole(roleChanges.get(m.userId)!) : null,
            })),
        members: allMembers
            .map((m) => ({ id: m.userId, name: m.groupNickname || m.user.lineDisplayName }))
            .sort((a, b) => a.name.localeCompare(b.name, 'zh-TW')),
        boxes,
        categories: Object.entries(CATEGORY_LABELS).map(([value, label]) => ({ value, label })),
    }
}

// 保留期限狀態：保留天數、上次清除（有刪到紀錄的那次）、一個月內會被清除的筆數（後台提醒先下載）
export async function retentionStatus(shopId: string, now = new Date()) {
    const days = retentionDays()
    const { from, to } = expiringRange(now, days)
    const [last, expiringCount] = await Promise.all([
        prisma.auditLog.findFirst({
            where: { shopId, actionType: 'AUDIT_CLEANUP' },
            orderBy: { createdAt: 'desc' },
            select: { createdAt: true, afterVal: true },
        }),
        prisma.auditLog.count({
            where: { shopId, createdAt: { gte: from, lt: to }, actionType: { notIn: KEEP_ACTIONS } },
        }),
    ])
    const deleted = (last?.afterVal as { deleted?: number } | null)?.deleted ?? 0
    return {
        days,
        keepActions: KEEP_ACTIONS.map(actionLabel),
        lastCleanup: last ? { at: last.createdAt.toISOString(), deleted } : null,
        expiringCount,
        expiringBefore: to.toISOString(),
    }
}
