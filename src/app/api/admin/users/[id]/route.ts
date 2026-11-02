import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireAdmin } from '@/lib/current-user'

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
