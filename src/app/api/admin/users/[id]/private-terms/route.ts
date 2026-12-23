import { NextResponse } from 'next/server'
import { prisma } from '@/lib/core/prisma'
import { requireAdmin } from '@/lib/core/current-user'
import { serverErrorMessage } from '@/lib/core/api-error'
import { parseTerm } from '@/lib/box-preorder/box-preorder-rules'
import { getMemberTerms, setMemberTerm } from '@/lib/box-preorder/private'

// 會員的整盒專屬價（機密，只有管理員；lib/box-preorder/private）
// - GET：{ term: { discountType, discountVal, note } | null }
// - PUT：body { term: { discountType: 'COST' | 'MINUS' | 'PERCENT', discountVal? } | null, note? }；null = 取消
// 已結帳的整盒訂單不受影響（結帳時鎖單價）；還沒結帳的下次載入就用新的價格

type Params = { params: Promise<{ id: string }> }
const fail = (error: string, status = 400) => NextResponse.json({ success: false, error }, { status })

export async function GET(_request: Request, { params }: Params) {
    try {
        const auth = await requireAdmin()
        if ('error' in auth) return auth.error
        const userId = (await params).id
        const terms = await getMemberTerms(auth.user, prisma, auth.user.shopId, [userId])
        return NextResponse.json({ success: true, term: terms.get(userId) ?? null })
    } catch (error) {
        return fail(serverErrorMessage(error), 500)
    }
}

export async function PUT(request: Request, { params }: Params) {
    try {
        const auth = await requireAdmin()
        if ('error' in auth) return auth.error
        const userId = (await params).id
        const shopId = auth.user.shopId
        const body = await request.json().catch(() => ({}))
        const parsed = parseTerm(body?.term)
        if (!parsed.ok) return fail(parsed.error)
        const note = typeof body?.note === 'string' && body.note.trim() ? body.note.trim().slice(0, 50) : null
        const member = await prisma.shopMember.findUnique({ where: { shopId_userId: { shopId, userId } }, select: { userId: true } })
        if (!member) return fail('找不到這位會員', 404)
        await prisma.$transaction(async (tx) => {
            const before = (await getMemberTerms(auth.user, tx, shopId, [userId])).get(userId) ?? null
            await setMemberTerm(auth.user, tx, shopId, userId, parsed.term, note)
            await tx.auditLog.create({
                data: { shopId, actorUserId: auth.user.id, targetUserId: userId, actionType: 'MEMBER_TERM_UPDATE', beforeVal: before ?? undefined, afterVal: parsed.term ? { ...parsed.term, note } : undefined },
            })
        })
        return NextResponse.json({ success: true, message: parsed.term ? '已儲存整盒專屬價' : '已取消整盒專屬價' })
    } catch (error) {
        return fail(serverErrorMessage(error), 500)
    }
}
