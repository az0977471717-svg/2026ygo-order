import { NextResponse } from 'next/server'
import { timingSafeEqual } from 'crypto'
import { prisma } from '@/lib/core/prisma'
import { SYSTEM_ACTOR } from '@/lib/audit/actions'
import { KEEP_ACTIONS, cleanupCutoff, retentionDays } from '@/lib/audit/retention'
import { serverErrorMessage } from '@/lib/core/api-error'
import { pingHealthcheck } from '@/lib/core/healthcheck'
import { cleanupRateLimits } from '@/lib/core/rate-limit'

// 定期清除過期的操作紀錄：Vercel Cron 每天呼叫一次（vercel.json）
// - 只接受帶正確 CRON_SECRET 的請求（Vercel 會自動帶 Authorization: Bearer <CRON_SECRET>）；沒設定時一律拒絕
// - 刪除超過保留期限（lib/audit/retention.ts）的紀錄，KEEP_ACTIONS（計算會用到的）不刪
// - 每家店有刪到紀錄時寫一筆 AUDIT_CLEANUP（操作人為 SYSTEM），後台操作紀錄頁顯示「上次清除」
// 刪除前不另外備份：管理員可在到期前一個月從後台看到提醒並下載 CSV
// 順便清掉用不到的暫存資料（不寫操作紀錄）：
// - 過期的分卡分組連結（當天 23:59 就失效，之後只是佔位置）
// - 超過 30 天的下單送出紀錄（order_submissions，只用來防網路斷線重送重複下單，幾分鐘內有用）
// - 一小時前的速率限制計次（rate_limits，每分鐘重算）
const SUBMISSION_KEEP_DAYS = 30

function authorized(request: Request) {
    const secret = process.env.CRON_SECRET
    if (!secret) return false
    const a = Buffer.from(request.headers.get('authorization') ?? '')
    const b = Buffer.from(`Bearer ${secret}`)
    return a.length === b.length && timingSafeEqual(a, b)
}

export async function GET(request: Request) {
    if (!authorized(request)) {
        return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 })
    }
    try {
        const days = retentionDays()
        const cutoff = cleanupCutoff(new Date(), days)
        const where = { createdAt: { lt: cutoff }, actionType: { notIn: KEEP_ACTIONS } }

        // 依店家分組，各自記一筆清除紀錄
        const groups = await prisma.auditLog.groupBy({ by: ['shopId'], where, _count: { _all: true } })
        const results: { shopId: string; deleted: number }[] = []
        for (const g of groups) {
            const deleted = await prisma.$transaction(async (tx) => {
                const { count } = await tx.auditLog.deleteMany({ where: { ...where, shopId: g.shopId } })
                if (count > 0) {
                    await tx.auditLog.create({
                        data: {
                            shopId: g.shopId,
                            actorUserId: SYSTEM_ACTOR,
                            actionType: 'AUDIT_CLEANUP',
                            afterVal: { deleted: count, before: cutoff.toLocaleDateString('sv-SE', { timeZone: 'Asia/Taipei' }), retentionDays: days },
                        },
                    })
                }
                return count
            })
            results.push({ shopId: g.shopId, deleted })
        }

        const now = new Date()
        const pickLinks = await prisma.pickLink.deleteMany({ where: { expiresAt: { lte: now } } })
        const submissions = await prisma.orderSubmission.deleteMany({
            where: { createdAt: { lt: new Date(now.getTime() - SUBMISSION_KEEP_DAYS * 24 * 60 * 60 * 1000) } },
        })

        const rateLimits = await cleanupRateLimits()

        await pingHealthcheck(process.env.HEALTHCHECK_CRON_URL, 'ok')

        return NextResponse.json({
            success: true,
            retentionDays: days,
            cutoff: cutoff.toISOString(),
            results,
            expiredPickLinks: pickLinks.count,
            oldSubmissions: submissions.count,
            oldRateLimits: rateLimits,
        })
    } catch (error) {
        const message = serverErrorMessage(error)
        await pingHealthcheck(process.env.HEALTHCHECK_CRON_URL, 'fail')
        return NextResponse.json({ success: false, error: message }, { status: 500 })
    }
}
