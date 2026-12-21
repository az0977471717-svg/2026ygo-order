import { NextResponse } from 'next/server'
import { prisma } from '@/lib/core/prisma'
import { requireAdmin } from '@/lib/core/current-user'
import { describeLogs, logWhere, parseLogFilters } from '@/lib/audit/query'
import { toCsv } from '@/lib/audit/csv'
import type { RoleChange } from '@/lib/audit/role-history'
import { serverErrorMessage } from '@/lib/core/api-error'

// 下載操作紀錄 CSV（只有管理員）：篩選條件同列表（/api/admin/logs），最新的在前
// 時間依台灣時間顯示；原始資料（前後值）以 JSON 放在最後兩欄，事後要查細節用
// 最多 MAX_ROWS 筆，超過時請縮小篩選範圍（例如選卡盒）分次下載
const MAX_ROWS = 20000
const BATCH = 1000

const ROLE_NAMES: Record<string, string> = { ADMIN: '管理員', ASSISTANT: '助手', PLAYER: '群友' }
const taipei = (iso: string) =>
    new Date(iso).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', hour12: false, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })

export async function GET(request: Request) {
    try {
        const auth = await requireAdmin()
        if ('error' in auth) return auth.error
        const shopId = auth.user.shopId

        const where = logWhere(shopId, parseLogFilters(new URL(request.url).searchParams))
        const total = await prisma.auditLog.count({ where })
        if (total > MAX_ROWS) {
            return NextResponse.json(
                { success: false, error: `符合的紀錄有 ${total} 筆，超過一次下載的上限 ${MAX_ROWS} 筆，請先選卡盒或分類縮小範圍` },
                { status: 400 }
            )
        }

        const rows: unknown[][] = [['時間', '操作人', '角色（當時）', '分類', '動作', '卡盒', '對象', '摘要', '動作代碼', '變更前', '變更後']]
        // 分批讀取，一次查詢的名稱對照不會太大；操作人的角色變更查過就記住（同一批人反覆出現），不用每批重查
        const roleCache = new Map<string, RoleChange[]>()
        let cursor: number | null = null
        while (true) {
            const batch: Awaited<ReturnType<typeof prisma.auditLog.findMany>> = await prisma.auditLog.findMany({
                where: cursor === null ? where : { AND: [where, { id: { lt: cursor } }] },
                orderBy: { id: 'desc' },
                take: BATCH,
            })
            if (batch.length === 0) break
            for (const l of await describeLogs(shopId, batch, roleCache)) {
                rows.push([
                    taipei(l.createdAt),
                    l.actorName,
                    l.actorRole ? (ROLE_NAMES[l.actorRole] ?? l.actorRole) : '',
                    l.category,
                    l.action,
                    l.box ? `${l.box.code} ${l.box.name}` : '',
                    l.targetName ?? '',
                    l.summary,
                    l.actionType,
                    l.beforeVal === null ? '' : JSON.stringify(l.beforeVal),
                    l.afterVal === null ? '' : JSON.stringify(l.afterVal),
                ])
            }
            if (batch.length < BATCH) break
            cursor = batch[batch.length - 1].id
        }

        const date = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Taipei' }).replace(/-/g, '')
        return new NextResponse(toCsv(rows), {
            headers: {
                'Content-Type': 'text/csv; charset=utf-8',
                'Content-Disposition': `attachment; filename="audit-logs-${date}.csv"`,
                'Cache-Control': 'no-store',
            },
        })
    } catch (error) {
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}
