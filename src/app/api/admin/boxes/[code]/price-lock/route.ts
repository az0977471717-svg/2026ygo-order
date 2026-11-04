import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireAdmin } from '@/lib/current-user'

// 價格定版 / 解除定版  body: { lock: boolean }
// - 定版：有人訂購的品項都必須已定價；定版後玩家才能結帳，管理員不能直接改價（要用「定版後改價」）
// - 解除定版：只限還沒有人結帳（有人結帳後整體改價對已結帳的人不公平，改用定版後改價 + 退款）
export async function POST(request: Request, { params }: { params: Promise<{ code: string }> }) {
    try {
        const auth = await requireAdmin()
        if ('error' in auth) return auth.error

        const body = await request.json().catch(() => ({}))
        if (typeof body?.lock !== 'boolean') {
            return NextResponse.json({ success: false, error: '參數錯誤' }, { status: 400 })
        }

        const box = await prisma.box.findUnique({
            where: { code: (await params).code },
            select: { id: true, pricesLockedAt: true },
        })
        if (!box) return NextResponse.json({ success: false, error: '找不到此卡盒' }, { status: 404 })

        if (body.lock) {
            if (box.pricesLockedAt) return NextResponse.json({ success: false, error: '已經定版' }, { status: 409 })
            const unpriced = await prisma.cardSku.findMany({
                where: { card: { boxId: box.id }, referencePrice: null, tickets: { some: { status: 'ACTIVE' } } },
                select: { rarity: true, card: { select: { cardNumber: true } } },
                orderBy: { id: 'asc' },
            })
            if (unpriced.length > 0) {
                const list = unpriced.slice(0, 10).map((s) => `${s.card.cardNumber} ${s.rarity}`)
                return NextResponse.json(
                    {
                        success: false,
                        error: `還有 ${unpriced.length} 個有人訂購的品項沒有定價：${list.join('、')}${unpriced.length > 10 ? '…' : ''}`,
                    },
                    { status: 409 }
                )
            }
        } else {
            if (!box.pricesLockedAt) return NextResponse.json({ success: false, error: '尚未定版' }, { status: 409 })
            const checkedOut = await prisma.order.count({ where: { boxId: box.id, checkedOutAt: { not: null } } })
            if (checkedOut > 0) {
                return NextResponse.json(
                    {
                        success: false,
                        error: `已有 ${checkedOut} 位玩家結帳，不能解除定版；需要改價請用「定版後改價」，會自動為已結帳的玩家記錄退款`,
                    },
                    { status: 409 }
                )
            }
        }

        const now = new Date()
        // 條件更新：同時按兩次只有一次會成功
        const updated = await prisma.box.updateMany({
            where: { id: box.id, pricesLockedAt: body.lock ? null : { not: null } },
            data: { pricesLockedAt: body.lock ? now : null },
        })
        if (updated.count === 0) {
            return NextResponse.json({ success: false, error: '定版狀態剛剛有變動，請重新整理' }, { status: 409 })
        }
        await prisma.auditLog.create({
            data: {
                boxId: box.id,
                actorUserId: auth.user.id,
                actionType: body.lock ? 'PRICE_LOCK' : 'PRICE_UNLOCK',
                beforeVal: { pricesLockedAt: box.pricesLockedAt },
                afterVal: { pricesLockedAt: body.lock ? now : null },
            },
        })

        return NextResponse.json({
            success: true,
            message: body.lock ? '價格已定版，玩家配卡公布後即可結帳' : '已解除定版，可以重新修改價格',
        })
    } catch (error: any) {
        return NextResponse.json({ success: false, error: error.message }, { status: 500 })
    }
}
