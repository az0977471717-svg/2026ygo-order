import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireAdmin } from '@/lib/current-user'
import { revalidateBox } from '@/lib/catalog'

// 卡盒設定頁用的基本資料（不含卡片與明細），以及刪除 / 封存需要知道的數字
export async function GET(_request: Request, { params }: { params: Promise<{ code: string }> }) {
    try {
        const auth = await requireAdmin()
        if ('error' in auth) return auth.error

        const { code } = await params
        const box = await prisma.box.findUnique({
            where: { code },
            select: {
                id: true,
                code: true,
                name: true,
                status: true,
                statusBeforeArchive: true,
                releaseDate: true,
                openAt: true,
                closeAt: true,
                allocatedAt: true,
                _count: { select: { cards: true, orders: true } },
            },
        })
        if (!box) {
            return NextResponse.json({ success: false, error: '找不到此卡盒' }, { status: 404 })
        }
        const pendingReturns = await prisma.orderCardTicket.count({
            where: { status: 'ACTIVE', returnRequestedAt: { not: null }, order: { boxId: box.id } },
        })
        const { _count, id: _id, ...rest } = box
        void _id
        return NextResponse.json({
            success: true,
            box: { ...rest, cardCount: _count.cards, orderCount: _count.orders, pendingReturns },
        })
    } catch (error: any) {
        return NextResponse.json({ success: false, error: error.message }, { status: 500 })
    }
}

// 修改卡盒名稱、發售日、預購開放 / 截止時間（有傳的欄位才更新）
export async function PATCH(request: Request, { params }: { params: Promise<{ code: string }> }) {
    try {
        const auth = await requireAdmin()
        if ('error' in auth) return auth.error

        const { code } = await params
        const body = await request.json().catch(() => ({}))

        const box = await prisma.box.findUnique({ where: { code } })
        if (!box) {
            return NextResponse.json({ success: false, error: '找不到此卡盒' }, { status: 404 })
        }

        const data: { name?: string; releaseDate?: Date; openAt?: Date; closeAt?: Date } = {}
        if (body?.name !== undefined) {
            const name = typeof body.name === 'string' ? body.name.trim() : ''
            if (!name || name.length > 100) {
                return NextResponse.json({ success: false, error: '請填寫卡盒名稱（限 100 字）' }, { status: 400 })
            }
            data.name = name
        }
        // 前端傳 ISO 字串（含時區），避免伺服器與瀏覽器時區不同造成時間偏移
        for (const key of ['releaseDate', 'openAt', 'closeAt'] as const) {
            if (body?.[key] === undefined) continue
            const d = new Date(body[key])
            if (Number.isNaN(d.getTime())) {
                return NextResponse.json({ success: false, error: '日期格式錯誤' }, { status: 400 })
            }
            data[key] = d
        }
        if ((data.openAt ?? box.openAt) >= (data.closeAt ?? box.closeAt)) {
            return NextResponse.json({ success: false, error: '截止時間必須晚於開放時間' }, { status: 400 })
        }
        if (Object.keys(data).length === 0) {
            return NextResponse.json({ success: false, error: '沒有要更新的欄位' }, { status: 400 })
        }

        const updated = await prisma.box.update({ where: { code }, data })
        await prisma.auditLog.create({
            data: {
                boxId: box.id,
                actorUserId: auth.user.id,
                actionType: 'BOX_UPDATE',
                beforeVal: Object.fromEntries(Object.keys(data).map((k) => [k, box[k as keyof typeof data]])),
                afterVal: data,
            },
        })

        // 大廳與卡盒頁快取的名稱 / 時間要更新
        revalidateBox(code)
        return NextResponse.json({ success: true, box: updated })
    } catch (error: any) {
        return NextResponse.json({ success: false, error: error.message }, { status: 500 })
    }
}

// 刪除卡盒（給建錯卡盒用）：只限從來沒有人下過單的卡盒，連卡片與品項一起刪除
// body: { confirmCode } 需與卡盒代號相同，避免誤刪
// 有訂單（就算全部取消）的卡盒不能刪除，請改用封存，保留號碼牌與帳務紀錄
export async function DELETE(request: Request, { params }: { params: Promise<{ code: string }> }) {
    try {
        const auth = await requireAdmin()
        if ('error' in auth) return auth.error

        const { code } = await params
        const body = await request.json().catch(() => ({}))
        if (body?.confirmCode !== code) {
            return NextResponse.json({ success: false, error: '確認代號不符' }, { status: 400 })
        }

        const box = await prisma.box.findUnique({
            where: { code },
            select: { id: true, code: true, name: true, releaseDate: true, openAt: true, closeAt: true, status: true },
        })
        if (!box) {
            return NextResponse.json({ success: false, error: '找不到此卡盒' }, { status: 404 })
        }

        const deleted = await prisma.$transaction(async (tx) => {
            // 在交易中再檢查一次，避免檢查後剛好有人下單
            const orders = await tx.order.count({ where: { boxId: box.id } })
            if (orders > 0) return { orders }
            const skus = await tx.cardSku.deleteMany({ where: { card: { boxId: box.id } } })
            const cards = await tx.card.deleteMany({ where: { boxId: box.id } })
            await tx.box.delete({ where: { id: box.id } })
            await tx.auditLog.create({
                data: {
                    boxId: box.id,
                    actorUserId: auth.user.id,
                    actionType: 'BOX_DELETE',
                    beforeVal: { ...box, cards: cards.count, skus: skus.count },
                },
            })
            return { cards: cards.count }
        })
        if ('orders' in deleted) {
            return NextResponse.json(
                { success: false, error: `已有 ${deleted.orders} 位玩家下過單，不能刪除，請改用封存` },
                { status: 409 }
            )
        }

        revalidateBox(code)
        return NextResponse.json({ success: true, message: `已刪除卡盒 ${code}（${deleted.cards} 張卡）` })
    } catch (error: any) {
        return NextResponse.json({ success: false, error: error.message }, { status: 500 })
    }
}
