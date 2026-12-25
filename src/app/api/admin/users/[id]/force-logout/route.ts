import { NextResponse } from 'next/server'
import { prisma } from '@/lib/core/prisma'
import { requireAdmin } from '@/lib/core/current-user'
import { serverErrorMessage } from '@/lib/core/api-error'

// 強制重新登入（只有管理員）：把這位會員的登入版本 +1，所有裝置上的舊登入立刻失效，要重新用 LINE 登入
// 用途：手機遺失、借別人登入過、懷疑帳號被盜用。不改角色與狀態，重新登入後照常使用
// 不能對自己按（自己要登出直接按登出）
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
    try {
        const auth = await requireAdmin()
        if ('error' in auth) return auth.error

        const shopId = auth.user.shopId
        const { id } = await params
        if (id === auth.user.id) {
            return NextResponse.json({ success: false, error: '不能對自己強制重新登入，要登出請直接按登出' }, { status: 400 })
        }

        const done = await prisma.$transaction(async (tx) => {
            const member = await tx.shopMember.findUnique({ where: { shopId_userId: { shopId, userId: id } }, select: { userId: true } })
            if (!member) return false
            await tx.user.update({ where: { id }, data: { sessionVersion: { increment: 1 } } })
            await tx.auditLog.create({ data: { shopId, actorUserId: auth.user.id, targetUserId: id, actionType: 'USER_FORCE_LOGOUT' } })
            return true
        })
        if (!done) return NextResponse.json({ success: false, error: '找不到此會員' }, { status: 404 })

        return NextResponse.json({ success: true, message: '已讓這位會員所有裝置的登入失效，下次使用要重新用 LINE 登入' })
    } catch (error) {
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}
