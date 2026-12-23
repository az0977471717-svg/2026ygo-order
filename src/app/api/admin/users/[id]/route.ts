import { NextResponse } from 'next/server'
import { prisma } from '@/lib/core/prisma'
import { isConfiguredAdmin, requireAdmin, requireStaff } from '@/lib/core/current-user'
import { isStaffRole, memberUpdateDenial, type MemberUpdate } from '@/lib/core/roles'
import { isAnonymized, scrubAuditPersonalData, staffRecordUserIds } from '@/lib/members/member-cleanup'
import { serverErrorMessage } from '@/lib/core/api-error'
import { deleteMemberTerms } from '@/lib/box-preorder/private'
import { disableResultMessage, returnUnpaidCards } from '@/lib/members/disable-member'

// 群組暱稱上限（後台會員頁的輸入框同樣限制）
const MAX_GROUP_NICKNAME = 30

const STATUSES = ['PENDING', 'APPROVED', 'DISABLED']

// 審核會員（核准 / 停用）、設定群組暱稱、設定角色（PLAYER / ASSISTANT / ADMIN）；改的是這位會員在這家店的成員資料
// 誰能改什麼見 lib/core/roles.ts memberUpdateDenial：
// - 助手：只能核准待審核的會員、改暱稱；不能改任何人的角色（包含自己）
// - 管理員：審核、暱稱、角色都可以；不能停用自己、不能改自己的角色
// - 寫在環境變數 ADMIN_LINE_USER_IDS 的帳號每次登入會自動恢復管理員，要先從環境變數移除才能改
// 改回一般會員後，可以照一般規則停用（有後台操作紀錄的不能刪除）
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
    try {
        const auth = await requireStaff()
        if ('error' in auth) return auth.error
        const shopId = auth.user.shopId

        const { id } = await params
        const body = await request.json()
        const data: MemberUpdate = {}

        if (body?.status !== undefined) {
            if (!STATUSES.includes(body.status)) {
                return NextResponse.json({ success: false, error: '狀態值錯誤' }, { status: 400 })
            }
            data.status = body.status
        }
        if (body?.role !== undefined) data.role = String(body.role)
        if (body?.groupNickname !== undefined) {
            const nickname = typeof body.groupNickname === 'string' ? body.groupNickname.trim() : ''
            if ([...nickname].length > MAX_GROUP_NICKNAME) {
                return NextResponse.json({ success: false, error: `群組暱稱限 ${MAX_GROUP_NICKNAME} 字` }, { status: 400 })
            }
            data.groupNickname = nickname || null
        }

        const target = await prisma.shopMember.findUnique({
            where: { shopId_userId: { shopId, userId: id } },
            include: { user: { select: { lineUserId: true } } },
        })
        if (!target) {
            return NextResponse.json({ success: false, error: '找不到此會員' }, { status: 404 })
        }
        // 已清除個資的帳號只保留給對帳用，不能再核准或設定暱稱
        if (isAnonymized(target.user)) {
            return NextResponse.json({ success: false, error: '此會員已清除個資，無法修改' }, { status: 409 })
        }

        const denied = memberUpdateDenial(
            auth.user,
            { id, role: target.role, status: target.status, configuredAdmin: isConfiguredAdmin(target.user.lineUserId) },
            data
        )
        if (denied) {
            // 權限不足回 403，其他（例如要先核准）回 409
            return NextResponse.json({ success: false, error: denied.error }, { status: denied.forbidden ? 403 : 409 })
        }

        // 更新與操作紀錄在同一個交易：不會改了卻沒留下是誰改的
        const member = await prisma.$transaction(async (tx) => {
            const updated = await tx.shopMember.update({
                where: { shopId_userId: { shopId, userId: id } },
                data,
                include: { user: true },
            })
            // 審核紀錄寫入操作紀錄表，之後可追查是誰核准的
            await tx.auditLog.create({
                data: {
                    shopId,
                    actorUserId: auth.user.id,
                    targetUserId: id,
                    actionType: 'USER_UPDATE',
                    beforeVal: { status: target.status, groupNickname: target.groupNickname, role: target.role },
                    afterVal: { status: updated.status, groupNickname: updated.groupNickname, role: updated.role },
                },
            })
            return updated
        })

        // 停用：一起退回還沒封存的盒子裡配到、還沒結帳的卡（停用的人不能拿到卡，lib/members/disable-member）
        const justDisabled = target.status !== 'DISABLED' && member.status === 'DISABLED'
        const returned = justDisabled ? await returnUnpaidCards(shopId, id, auth.user.id) : null

        return NextResponse.json({
            success: true,
            // 有退卡（或沒退完）才回訊息，畫面另外跳提示
            ...(returned && (returned.tally.count > 0 || (returned.boxes ?? 0) > 0 || returned.failures.length > 0)
                ? { message: disableResultMessage(returned), returnFailures: returned.failures }
                : {}),
            user: {
                ...member.user,
                groupNickname: member.groupNickname,
                role: member.role,
                status: member.status,
            },
        })
    } catch (error) {
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}

// 刪除會員：只限從來沒在這家店下過單的一般會員（例如待審核的陌生人、測試帳號）
// - 移除這家店的成員資料；這個人沒有加入其他店、也沒有任何訂單時，LINE 帳號資料也整筆刪除
// - 下過單的會員請改用「清除個資」（/api/admin/users/[id]/anonymize），保留訂單與帳務紀錄
// - 管理員要先取消管理員；有後台操作紀錄的帳號不能刪除（紀錄只存 id，刪了就查不到是誰做的），請改用停用
// 對方之後再用 LINE 登入，會重新加入並從待審核開始
export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
    try {
        const auth = await requireAdmin()
        if ('error' in auth) return auth.error
        const shopId = auth.user.shopId

        const { id } = await params
        if (id === auth.user.id) {
            return NextResponse.json({ success: false, error: '不能刪除自己的帳號' }, { status: 400 })
        }

        const result = await prisma.$transaction(async (tx) => {
            // 鎖住會員再檢查：下單會先鎖會員，檢查後不會剛好下單
            const [locked] = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM users WHERE id = ${id} FOR UPDATE`
            if (!locked) return { status: 404, error: '找不到此會員' }
            const target = await tx.shopMember.findUnique({
                where: { shopId_userId: { shopId, userId: id } },
                select: { role: true },
            })
            if (!target) return { status: 404, error: '找不到此會員' }
            if (isStaffRole(target.role)) {
                return { status: 409, error: '這位是管理員或助手，請先改回一般會員再刪除' }
            }
            if ((await tx.order.count({ where: { userId: id, sale: { box: { shopId } } } })) > 0) {
                return { status: 409, error: '這位會員下過單，不能刪除，請改用「清除個資」（會保留訂單與帳務紀錄）' }
            }
            if ((await staffRecordUserIds(tx, [id])).size > 0) {
                return { status: 409, error: '這個帳號有後台操作紀錄（審核、改價、財務等），刪除後會查不到是誰做的，請改用「停用」' }
            }
            await scrubAuditPersonalData(tx, [id])
            await deleteMemberTerms(tx, [id])
            await tx.shopMember.delete({ where: { shopId_userId: { shopId, userId: id } } })
            const [others, orders] = await Promise.all([
                tx.shopMember.count({ where: { userId: id } }),
                tx.order.count({ where: { userId: id } }),
            ])
            if (others === 0 && orders === 0) await tx.user.delete({ where: { id } })
            // 紀錄不存名稱等個資，只記 id
            await tx.auditLog.create({ data: { shopId, actorUserId: auth.user.id, targetUserId: id, actionType: 'USER_DELETE' } })
            return null
        })
        if (result) return NextResponse.json({ success: false, error: result.error }, { status: result.status })

        return NextResponse.json({ success: true, message: '已刪除會員' })
    } catch (error) {
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}
