import { NextResponse } from 'next/server'
import { prisma } from '@/lib/core/prisma'
import { isConfiguredAdmin, requireAdmin } from '@/lib/core/current-user'
import { isAnonymized, scrubAuditPersonalData, staffRecordUserIds } from '@/lib/members/member-cleanup'
import { serverErrorMessage } from '@/lib/core/api-error'

const STATUSES = ['PENDING', 'APPROVED', 'DISABLED']

// 審核會員（核准 / 停用）、設定群組暱稱、取消管理員（role: 'PLAYER'）；改的是這位會員在這家店的成員資料
// 取消管理員：控制管理員人數用；不能取消自己；寫在環境變數 ADMIN_LINE_USER_IDS 的帳號每次登入會自動恢復，
// 要先從環境變數移除。取消後就是一般會員，可以照一般規則停用（有後台操作紀錄的不能刪除）
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
    try {
        const auth = await requireAdmin()
        if ('error' in auth) return auth.error
        const shopId = auth.user.shopId

        const { id } = await params
        const body = await request.json()
        const data: { status?: string; groupNickname?: string | null; role?: string } = {}

        if (body?.status !== undefined) {
            if (!STATUSES.includes(body.status)) {
                return NextResponse.json({ success: false, error: '狀態值錯誤' }, { status: 400 })
            }
            // 避免管理員把自己停用後被鎖在後台外
            if (id === auth.user.id && body.status !== 'APPROVED') {
                return NextResponse.json({ success: false, error: '不能停用自己的帳號' }, { status: 400 })
            }
            data.status = body.status
        }
        if (body?.role !== undefined) {
            if (body.role !== 'PLAYER') {
                return NextResponse.json({ success: false, error: '只能取消管理員（改為一般會員）' }, { status: 400 })
            }
            if (id === auth.user.id) {
                return NextResponse.json({ success: false, error: '不能取消自己的管理員身分' }, { status: 400 })
            }
            data.role = 'PLAYER'
        }
        if (body?.groupNickname !== undefined) {
            const nickname = typeof body.groupNickname === 'string' ? body.groupNickname.trim() : ''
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

        if (data.role && isConfiguredAdmin(target.user.lineUserId)) {
            return NextResponse.json(
                {
                    success: false,
                    error: '這個帳號寫在環境變數 ADMIN_LINE_USER_IDS，下次登入會自動恢復管理員。請先從 Vercel 的環境變數移除，再回來取消',
                },
                { status: 409 }
            )
        }

        const member = await prisma.shopMember.update({
            where: { shopId_userId: { shopId, userId: id } },
            data,
            include: { user: true },
        })

        // 審核紀錄寫入操作紀錄表，之後可追查是誰核准的
        await prisma.auditLog.create({
            data: {
                shopId,
                actorUserId: auth.user.id,
                targetUserId: id,
                actionType: 'USER_UPDATE',
                beforeVal: { status: target.status, groupNickname: target.groupNickname, role: target.role },
                afterVal: { status: member.status, groupNickname: member.groupNickname, role: member.role },
            },
        })

        return NextResponse.json({
            success: true,
            user: {
                ...member.user,
                groupNickname: member.groupNickname,
                role: member.role,
                status: member.status,
            },
        })
    } catch (error: any) {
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
            if (target.role === 'ADMIN') {
                return { status: 409, error: '這位是管理員，請先「取消管理員」再刪除' }
            }
            if ((await tx.order.count({ where: { userId: id, box: { shopId } } })) > 0) {
                return { status: 409, error: '這位會員下過單，不能刪除，請改用「清除個資」（會保留訂單與帳務紀錄）' }
            }
            if ((await staffRecordUserIds(tx, [id])).size > 0) {
                return { status: 409, error: '這個帳號有後台操作紀錄（審核、改價、財務等），刪除後會查不到是誰做的，請改用「停用」' }
            }
            await scrubAuditPersonalData(tx, [id])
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
    } catch (error: any) {
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}
