import { NextResponse } from 'next/server'
import { Prisma } from '@/generated/prisma/client'
import { prisma } from '@/lib/core/prisma'
import { requireAdmin } from '@/lib/core/current-user'
import { isStaffRole } from '@/lib/core/roles'
import { anonymizedLineUserId, anonymizedName, isAnonymized, scrubAuditPersonalData } from '@/lib/members/member-cleanup'
import { serverErrorMessage } from '@/lib/core/api-error'
import { deleteMemberTerms } from '@/lib/box-preorder/private'

// 清除個資（給下過單、且本人要求刪除資料的會員；一般退群請用「停用」，帳務上才看得到是誰）
// - 名稱改為「已刪除會員 #編號」，清掉 LINE 帳號；所有店家的成員資料清掉群組暱稱、改為停用
// - 訂單、號碼牌、帳務紀錄全部保留，金額才對得起來
// - 條件：不是管理員、參加過的卡盒都已封存（結團）、沒有待處理的退款 / 補繳；之後有新條件再加在這裡
// - 先鎖會員（下單也會先鎖會員，清除期間不會剛好下單），再對參加過的卡盒加共享鎖並讀最新狀態
//   （重新開團要改卡盒狀態，會等清除完成；已經重新開團的，這裡讀得到而擋下）
// - 本人之後再用 LINE 登入，會建立全新的帳號（看不到以前的訂單）
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
    try {
        const auth = await requireAdmin()
        if ('error' in auth) return auth.error

        const shopId = auth.user.shopId
        const { id } = await params
        if (id === auth.user.id) {
            return NextResponse.json({ success: false, error: '不能清除自己的帳號' }, { status: 400 })
        }

        const result = await prisma.$transaction(async (tx) => {
            const [locked] = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM users WHERE id = ${id} FOR UPDATE`
            if (!locked) return { status: 404, error: '找不到此會員' }
            const member = await tx.shopMember.findUnique({
                where: { shopId_userId: { shopId, userId: id } },
                select: { role: true },
            })
            if (!member) return { status: 404, error: '找不到此會員' }
            // 個資與 shopMember 停用會套用到整個帳號，所以檢查這個人在所有店家的身分與訂單
            const target = await tx.user.findUniqueOrThrow({
                where: { id },
                select: {
                    lineUserId: true,
                    memberships: { select: { role: true } },
                    orders: {
                        select: {
                            saleId: true,
                            _count: { select: { adjustments: { where: { status: 'OPEN' } } } },
                        },
                    },
                },
            })
            if (isAnonymized(target)) return { status: 409, error: '此會員已經清除過個資' }
            if (isStaffRole(member.role) || target.memberships.some((m) => isStaffRole(m.role))) {
                return { status: 409, error: '這位是管理員或助手，請先改回一般會員' }
            }
            if (target.orders.length === 0) return { status: 409, error: '這位會員沒有下過單，請直接刪除' }

            // 鎖住這些訂單的販售（共享鎖），狀態以鎖住後讀到的為準；卡盒代號只是顯示用
            const boxes = await tx.$queryRaw<{ code: string; status: string }[]>`
                SELECT b.code, s.status FROM sales s
                JOIN boxes b ON b.id = s.box_id
                WHERE s.id IN (${Prisma.join(target.orders.map((o) => o.saleId))})
                ORDER BY s.id
                FOR SHARE OF s`
            const activeBoxes = boxes.filter((b) => b.status !== 'ARCHIVED').map((b) => b.code)
            if (activeBoxes.length > 0) {
                return { status: 409, error: `還有單卡預購沒有結束：${activeBoxes.join("、")}，結束後才能清除個資` }
            }
            const openAdjustments = target.orders.reduce((sum, o) => sum + o._count.adjustments, 0)
            if (openAdjustments > 0) {
                return { status: 409, error: `還有 ${openAdjustments} 筆退款 / 補繳沒有結清，請先到財務頁處理` }
            }

            // 整盒專屬價是個人的優惠設定，清除個資時一起刪
            await deleteMemberTerms(tx, [id])
            await tx.user.update({
                where: { id },
                data: {
                    lineUserId: anonymizedLineUserId(id),
                    lineDisplayName: anonymizedName(id),
                },
            })
            await tx.shopMember.updateMany({
                where: { userId: id },
                data: { groupNickname: null, role: 'PLAYER', status: 'DISABLED' },
            })
            await scrubAuditPersonalData(tx, [id])
            // 紀錄不存名稱等個資，只記 id
            await tx.auditLog.create({ data: { shopId, actorUserId: auth.user.id, targetUserId: id, actionType: 'USER_ANONYMIZE' } })
            return null
        })
        if (result) return NextResponse.json({ success: false, error: result.error }, { status: result.status })

        return NextResponse.json({ success: true, message: '已清除個資，訂單與帳務紀錄保留' })
    } catch (error) {
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}
