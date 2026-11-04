import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireAdmin } from '@/lib/current-user'
import { isAnonymized, scrubAuditPersonalData } from '@/lib/member-cleanup'

const STATUSES = ['PENDING', 'APPROVED', 'DISABLED']

// 審核會員（核准 / 停用）與設定群組暱稱
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
    try {
        const auth = await requireAdmin()
        if ('error' in auth) return auth.error

        const { id } = await params
        const body = await request.json()
        const data: { status?: string; groupNickname?: string | null } = {}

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
        if (body?.groupNickname !== undefined) {
            const nickname = typeof body.groupNickname === 'string' ? body.groupNickname.trim() : ''
            data.groupNickname = nickname || null
        }

        const target = await prisma.user.findUnique({ where: { id } })
        if (!target) {
            return NextResponse.json({ success: false, error: '找不到此會員' }, { status: 404 })
        }
        // 已清除個資的帳號只保留給對帳用，不能再核准或設定暱稱
        if (isAnonymized(target)) {
            return NextResponse.json({ success: false, error: '此會員已清除個資，無法修改' }, { status: 409 })
        }

        const user = await prisma.user.update({ where: { id }, data })

        // 審核紀錄寫入操作紀錄表，之後可追查是誰核准的
        await prisma.auditLog.create({
            data: {
                actorUserId: auth.user.id,
                targetUserId: id,
                actionType: 'USER_UPDATE',
                beforeVal: { status: target.status, groupNickname: target.groupNickname },
                afterVal: { status: user.status, groupNickname: user.groupNickname },
            },
        })

        return NextResponse.json({ success: true, user })
    } catch (error: any) {
        return NextResponse.json({ success: false, error: error.message }, { status: 500 })
    }
}

// 刪除會員：只限從來沒下過單的會員（例如待審核的陌生人、測試帳號），整筆刪除
// 下過單的會員請改用「清除個資」（/api/admin/users/[id]/anonymize），保留訂單與帳務紀錄
// 對方之後再用 LINE 登入，會重新建立帳號並從待審核開始
export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
    try {
        const auth = await requireAdmin()
        if ('error' in auth) return auth.error

        const { id } = await params
        if (id === auth.user.id) {
            return NextResponse.json({ success: false, error: '不能刪除自己的帳號' }, { status: 400 })
        }

        const result = await prisma.$transaction(async (tx) => {
            const target = await tx.user.findUnique({
                where: { id },
                select: { id: true, _count: { select: { orders: true } } },
            })
            if (!target) return { status: 404, error: '找不到此會員' }
            // 在交易中檢查，避免檢查後剛好下單
            if (target._count.orders > 0) {
                return { status: 409, error: '這位會員下過單，不能刪除，請改用「清除個資」（會保留訂單與帳務紀錄）' }
            }
            await scrubAuditPersonalData(tx, [id])
            await tx.user.delete({ where: { id } })
            // 紀錄不存名稱等個資，只記 id
            await tx.auditLog.create({ data: { actorUserId: auth.user.id, targetUserId: id, actionType: 'USER_DELETE' } })
            return null
        })
        if (result) return NextResponse.json({ success: false, error: result.error }, { status: result.status })

        return NextResponse.json({ success: true, message: '已刪除會員' })
    } catch (error: any) {
        return NextResponse.json({ success: false, error: error.message }, { status: 500 })
    }
}
