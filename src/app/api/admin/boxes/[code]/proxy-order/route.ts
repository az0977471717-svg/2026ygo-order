import { shopSaleWhere } from '@/lib/core/shop'
import { NextResponse } from 'next/server'
import { prisma } from '@/lib/core/prisma'
import { requireStaff } from '@/lib/core/current-user'
import { displayName } from '@/lib/box/display-name'
import { OrderConflict, parseOrderItems, placeOrder } from '@/lib/order/place-order'
import { serverErrorMessage } from '@/lib/core/api-error'
import { revalidateLobbyLeftovers } from '@/lib/order/lobby-leftovers'
import { parseSubmissionKey } from '@/lib/order/submission'

// 管理員代加剩卡（開盒現場有人要多買剩卡，不用請他自己打開系統）
// - 只限公布配卡後的剩卡加購：剩卡先搶先得、沒有號碼牌先後的問題；公布前代下單等於替人搶號碼牌，不開放
// - 規則與群友自己買剩卡完全相同（lib/order/place-order）：只能買有剩的張數、定版後未定價的不能買、已結帳的變成補結帳
// - 操作紀錄記下是哪位管理員代加（LEFTOVER_PURCHASE，byAdmin），群友在「我的訂單」看得到這些卡
// body: { userId, items: [{ skuId, qty }], submissionKey }（submissionKey：冪等鍵，重送時沿用，見 lib/order/submission）
export async function POST(request: Request, { params }: { params: Promise<{ code: string }> }) {
    try {
        const auth = await requireStaff()
        if ('error' in auth) return auth.error

        const body = await request.json().catch(() => ({}))
        const userId = typeof body?.userId === 'string' ? body.userId : ''
        if (!userId) return NextResponse.json({ success: false, error: '請選擇群友' }, { status: 400 })
        const parsed = parseOrderItems(body?.items)
        if ('error' in parsed) return NextResponse.json({ success: false, error: parsed.error }, { status: 400 })
        const submissionKey = parseSubmissionKey(body?.submissionKey)
        if (submissionKey === undefined) {
            return NextResponse.json({ success: false, error: '缺少必要參數或格式錯誤' }, { status: 400 })
        }

        const box = await prisma.sale.findFirst({ where: await shopSaleWhere((await params).code), select: { id: true, boxId: true } })
        if (!box) return NextResponse.json({ success: false, error: '找不到此卡盒' }, { status: 404 })
        // 只能替這家店的成員下單
        const member = await prisma.shopMember.findUnique({
            where: { shopId_userId: { shopId: auth.user.shopId, userId } },
            select: { groupNickname: true, status: true, user: { select: { lineDisplayName: true } } },
        })
        const target = member && { groupNickname: member.groupNickname, lineDisplayName: member.user.lineDisplayName }
        if (!target) return NextResponse.json({ success: false, error: '找不到此會員' }, { status: 404 })
        // 停用的會員不能拿到卡（lib/members/disabled-where）
        if (member.status === 'DISABLED') return NextResponse.json({ success: false, error: '這位會員已停用，不能代為下單' }, { status: 409 })

        const { ticketNo, createdCount, afterCheckout } = await placeOrder({
            userId,
            saleId: box.id,
            items: parsed.items,
            actorUserId: auth.user.id,
            leftoverOnly: true,
            byAdmin: true,
            submissionKey,
        })

        revalidateLobbyLeftovers()
        return NextResponse.json({
            success: true,
            message:
                `已替「${displayName(target)}」加入 ${createdCount} 張剩卡（號碼牌 #${ticketNo}）。` +
                (afterCheckout ? '\n這位群友先前已結帳，新加的卡要到「我的訂單」補結帳。' : ''),
        })
    } catch (error) {
        if (error instanceof OrderConflict) {
            return NextResponse.json({ success: false, error: error.message }, { status: error.status })
        }
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}
