import 'server-only'

import { prisma } from '@/lib/core/prisma'
import { MAX_MAINTENANCE_MESSAGE } from '@/lib/core/maintenance-status'
import { getShopIdForProxy } from '@/lib/core/shop'
import { isAdmin } from '@/lib/core/roles'
import { sessionVersionMatches, type SessionValue } from '@/lib/core/session-value'
import { MAINTENANCE_CACHE_MS } from '@/lib/core/timing'

// 系統維護模式（只在伺服器端使用）
// - 狀態存在 shop_settings（每家店一列），管理員在後台首頁切換
// - 開啟時 src/proxy.ts 擋下所有請求：只有這家店已核准的管理員能使用，
//   其他人的頁面換成「系統維護中」、API 回 503；登入狀態不清除，維護結束後重新整理即可繼續使用
// - 每個請求都會經過 proxy，所以狀態與管理員身分在記憶體快取 CACHE_MS，切換後最多 CACHE_MS 內全部生效
//   （時間在 lib/core/timing 調）

const CACHE_MS = MAINTENANCE_CACHE_MS
export { MAX_MAINTENANCE_MESSAGE }

export type MaintenanceState = { on: boolean; message: string | null; since: Date | null }

let stateCache: { value: MaintenanceState; at: number } | null = null
const adminCache = new Map<string, { value: boolean; at: number }>()

export async function getMaintenance(): Promise<MaintenanceState> {
    if (stateCache && Date.now() - stateCache.at < CACHE_MS) return stateCache.value
    const shopId = await getShopIdForProxy()
    const row = await prisma.shopSetting.findUnique({ where: { shopId } })
    const value = { on: row?.maintenance ?? false, message: row?.maintenanceMessage ?? null, since: row?.maintenanceSince ?? null }
    stateCache = { value, at: Date.now() }
    return value
}

// 維護期間可以使用的人：只有這家店已核准的管理員（助手也一起擋下）
export async function canBypassMaintenance(session: SessionValue | null): Promise<boolean> {
    if (!session) return false
    const { userId } = session
    // 快取以「id + 登入版本」為鍵：強制重新登入後，舊 cookie 不會沿用快取的放行結果
    const cacheKey = `${userId}.${session.version}`
    const cached = adminCache.get(cacheKey)
    if (cached && Date.now() - cached.at < CACHE_MS) return cached.value
    const shopId = await getShopIdForProxy()
    const member = await prisma.shopMember.findUnique({
        where: { shopId_userId: { shopId, userId } },
        select: { role: true, status: true, user: { select: { sessionVersion: true } } },
    })
    const value = isAdmin(member) && !!member && sessionVersionMatches(session, member.user.sessionVersion)
    // 只在維護期間查詢，人數不多；太多時整個清掉，避免無限成長
    if (adminCache.size > 1000) adminCache.clear()
    adminCache.set(cacheKey, { value, at: Date.now() })
    return value
}

export async function setMaintenance(on: boolean, message: string | null, actorUserId: string) {
    const shopId = await getShopIdForProxy()
    const data = {
        maintenance: on,
        maintenanceMessage: on ? message : null,
        maintenanceSince: on ? new Date() : null,
        updatedBy: actorUserId,
    }
    await prisma.$transaction(async (tx) => {
        const before = await tx.shopSetting.findUnique({ where: { shopId } })
        await tx.shopSetting.upsert({ where: { shopId }, update: data, create: { shopId, ...data } })
        await tx.auditLog.create({
            data: {
                shopId,
                actorUserId,
                actionType: on ? 'MAINTENANCE_ON' : 'MAINTENANCE_OFF',
                beforeVal: { maintenance: before?.maintenance ?? false, message: before?.maintenanceMessage ?? null },
                afterVal: { maintenance: on, message: data.maintenanceMessage },
            },
        })
    })
    // 同一個伺服器執行個體立刻生效；其他執行個體（含 proxy）在快取過期後生效
    stateCache = null
}
