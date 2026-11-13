import { NextResponse } from 'next/server'
import { prisma } from '@/lib/core/prisma'
import { requireStaff } from '@/lib/core/current-user'
import { shopBoxWhere } from '@/lib/core/shop'
import { pendingReturnWhere } from '@/lib/returns/returns'
import { serverErrorMessage } from '@/lib/core/api-error'

// 後台頁首導覽的提醒數字（admin-nav）：待審核會員、未結清的退款 / 補收；帶 ?box=代號 時另外回傳這盒待審核的退卡
// 只做幾個 count，每頁載入都會查，不放其他資料
export async function GET(request: Request) {
    try {
        const auth = await requireStaff()
        if ('error' in auth) return auth.error
        const shopId = auth.user.shopId
        const code = new URL(request.url).searchParams.get('box')

        const box = code ? await prisma.box.findUnique({ where: await shopBoxWhere(code), select: { id: true } }) : null
        const [pendingMembers, openAdjustments, pendingReturns] = await Promise.all([
            prisma.shopMember.count({ where: { shopId, status: 'PENDING' } }),
            prisma.orderAdjustment.count({ where: { status: 'OPEN', order: { box: { shopId } } } }),
            box ? prisma.orderCardTicket.count({ where: pendingReturnWhere(box.id) }) : Promise.resolve(0),
        ])
        return NextResponse.json({ success: true, pendingMembers, openAdjustments, pendingReturns })
    } catch (error: unknown) {
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}
