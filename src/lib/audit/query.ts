import 'server-only'

import { prisma } from '@/lib/core/prisma'
import { memberDisplayName } from '@/lib/box/display-name'
import type { Prisma } from '@/generated/prisma/client'
import { KEEP_ACTIONS, expiringRange, retentionDays } from './retention'
import { CATEGORY_LABELS, SYSTEM_ACTOR, actionCategory, actionLabel, actionTypesFor, summarize, type AuditCategory } from './actions'

// 後台「操作紀錄」查詢：頁面列表（/api/admin/logs）與下載 CSV（/api/admin/logs/export）共用
// 篩選：卡盒（id，或 'none' = 跟卡盒無關的紀錄）、操作人、分類、是否包含群友自己的操作
// 每筆附上中文動作、操作人名稱與角色、對象名稱、卡盒、摘要

export type LogFilters = {
    box: number | 'none' | null
    actor: string | null
    category: AuditCategory | null
    includePlayer: boolean
}

export function parseLogFilters(params: URLSearchParams): LogFilters {
    const box = params.get('box')
    const category = params.get('category')
    return {
        box: box === 'none' ? 'none' : box && /^\d+$/.test(box) ? Number(box) : null,
        actor: params.get('actor') || null,
        category: category && category in CATEGORY_LABELS ? (category as AuditCategory) : null,
        includePlayer: params.get('players') === '1',
    }
}

export function logWhere(shopId: string, f: LogFilters): Prisma.AuditLogWhereInput {
    return {
        shopId,
        ...(f.box === 'none' ? { boxId: null } : f.box !== null ? { boxId: f.box } : {}),
        ...(f.actor ? { actorUserId: f.actor } : {}),
        // 全部分類且包含群友操作時不篩動作類型（連未知的舊類型也列出）
        ...(f.category === null && f.includePlayer ? {} : { actionType: { in: actionTypesFor(f.category, f.includePlayer) } }),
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

// 把資料庫的紀錄轉成畫面要的格式：一次查齊這批紀錄用到的會員、卡盒、品項
export async function describeLogs(shopId: string, logs: RawLog[]): Promise<LogRow[]> {
    const userIds = new Set<string>()
    const skuIds = new Set<number>()
    const boxIds = new Set<number>()
    for (const l of logs) {
        if (l.actorUserId !== SYSTEM_ACTOR) userIds.add(l.actorUserId)
        if (l.targetUserId) userIds.add(l.targetUserId)
        const after = l.afterVal as Record<string, unknown> | null
        if (typeof after?.promotedUserId === 'string') userIds.add(after.promotedUserId)
        if (l.skuId !== null) skuIds.add(l.skuId)
        // 單一品項的定價，摘要會顯示品項名稱
        if (l.actionType === 'SKU_PRICE_UPDATE' && after && Object.keys(after).length === 1) skuIds.add(Number(Object.keys(after)[0]))
        if (l.boxId !== null) boxIds.add(l.boxId)
    }

    const [users, skus, boxes] = await Promise.all([
        prisma.user.findMany({
            where: { id: { in: [...userIds] } },
            select: { id: true, lineDisplayName: true, memberships: { where: { shopId }, select: { groupNickname: true, role: true } } },
        }),
        prisma.cardSku.findMany({ where: { id: { in: [...skuIds] } }, select: { id: true, rarity: true, card: { select: { cardNumber: true } } } }),
        prisma.box.findMany({ where: { id: { in: [...boxIds] }, shopId }, select: { id: true, code: true, name: true } }),
    ])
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
        actorRole: l.actorUserId === SYSTEM_ACTOR ? null : (userById.get(l.actorUserId)?.memberships[0]?.role ?? null),
        targetName: l.targetUserId && l.targetUserId !== l.actorUserId ? (nameOf(l.targetUserId) ?? '已刪除會員') : null,
        box: l.boxId !== null ? (boxById.get(l.boxId) ?? null) : null,
        summary: summarize(l, ctx),
        beforeVal: l.beforeVal,
        afterVal: l.afterVal,
    }))
}

// 篩選選單用：有紀錄的後台人員（管理員、助手，以及曾經操作過後台的人）與卡盒
export async function logFilterOptions(shopId: string) {
    const [staff, boxes] = await Promise.all([
        prisma.shopMember.findMany({
            where: { shopId, role: { in: ['ADMIN', 'ASSISTANT'] } },
            select: { userId: true, role: true, groupNickname: true, user: { select: { lineDisplayName: true } } },
        }),
        prisma.box.findMany({ where: { shopId }, orderBy: { releaseDate: 'desc' }, select: { id: true, code: true, name: true } }),
    ])
    return {
        actors: staff.map((m) => ({ id: m.userId, name: m.groupNickname || m.user.lineDisplayName, role: m.role })),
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
