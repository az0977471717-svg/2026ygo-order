import { getCurrentShopId, shopBoxWhere } from '@/lib/core/shop'
import { NextResponse } from 'next/server'
import { prisma } from '@/lib/core/prisma'
import { requireAdmin } from '@/lib/core/current-user'
import { revalidateBox } from '@/lib/box/catalog'
import { BoxConflict, lockBox } from '@/lib/core/box-lock'
import { pendingReturnWhere } from '@/lib/returns/returns'
import { serverErrorMessage } from '@/lib/core/api-error'
import { deleteImagesAfterResponse } from '@/lib/ruten/r2'
import { parseOfficialUrl } from '@/lib/box/official-url'

// 卡盒設定頁用的基本資料（不含卡片與明細），以及刪除 / 封存需要知道的數字
export async function GET(_request: Request, { params }: { params: Promise<{ code: string }> }) {
    try {
        const auth = await requireAdmin()
        if ('error' in auth) return auth.error

        const { code } = await params
        const box = await prisma.box.findUnique({
            where: await shopBoxWhere(code),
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
                leftoverClosedAt: true,
                officialUrl: true,
                _count: { select: { cards: true, orders: true } },
            },
        })
        if (!box) {
            return NextResponse.json({ success: false, error: '找不到此卡盒' }, { status: 404 })
        }
        const pendingReturns = await prisma.orderCardTicket.count({
            where: pendingReturnWhere(box.id),
        })
        // 準備中（不開團）時曾導出露天：公開給玩家前要提醒確認開出張數（露天賣掉的卡要先扣掉）
        const lastRutenExport =
            box.status === 'DRAFT'
                ? await prisma.auditLog.findFirst({
                      where: { boxId: box.id, actionType: 'RUTEN_EXPORT' },
                      orderBy: { createdAt: 'desc' },
                      select: { createdAt: true, afterVal: true },
                  })
                : null
        const exportInfo = lastRutenExport?.afterVal as { rows?: number; qty?: number } | null | undefined
        const { _count, id: _id, ...rest } = box
        void _id
        return NextResponse.json({
            success: true,
            box: {
                ...rest,
                cardCount: _count.cards,
                orderCount: _count.orders,
                pendingReturns,
                rutenExport: lastRutenExport
                    ? { at: lastRutenExport.createdAt, rows: exportInfo?.rows ?? 0, qty: exportInfo?.qty ?? 0 }
                    : null,
            },
        })
    } catch (error: any) {
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}

// 「立即截單」容許的誤差：datetime-local 只到分鐘，選「現在這一分鐘」可能比現在早幾十秒
const CLOSE_NOW_TOLERANCE_MS = 60_000

// 修改卡盒名稱、發售日、官方商品頁、預購開放 / 截止時間（有傳的欄位才更新）
// 預購 / 加購是用「號碼牌建立時間 vs 截單時間」判斷的，改時間會讓已下的單被重新分類，因此有人下單後：
// - 名稱、發售日：隨時可改
// - 開放時間：不能改
// - 截單時間：只有截單前能改，且不能早於現在（延長截單、立即截單都可以）；截單後鎖定
//   要在截單後重新開放，請用封存後「重新開團」
// 還沒有人下單時（例如準備中）時間都可以自由調整
export async function PATCH(request: Request, { params }: { params: Promise<{ code: string }> }) {
    try {
        const auth = await requireAdmin()
        if ('error' in auth) return auth.error

        const { code } = await params
        const body = await request.json().catch(() => ({}))

        const box = await prisma.box.findUnique({ where: await shopBoxWhere(code) })
        if (!box) {
            return NextResponse.json({ success: false, error: '找不到此卡盒' }, { status: 404 })
        }

        const data: { name?: string; releaseDate?: Date; openAt?: Date; closeAt?: Date; officialUrl?: string | null } = {}
        if (body?.name !== undefined) {
            const name = typeof body.name === 'string' ? body.name.trim() : ''
            if (!name || name.length > 100) {
                return NextResponse.json({ success: false, error: '請填寫卡盒名稱（限 100 字）' }, { status: 400 })
            }
            data.name = name
        }
        // 官方商品頁：隨時可改，空白 = 拿掉
        if (body?.officialUrl !== undefined) {
            const official = parseOfficialUrl(body.officialUrl)
            if (!official.ok) return NextResponse.json({ success: false, error: official.error }, { status: 400 })
            data.officialUrl = official.url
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

        const updated = await prisma.$transaction(async (tx) => {
            // 鎖住卡盒：與下單依序執行，「有沒有人下單」「是否已截單」以交易內的最新狀態為準
            const current = await lockBox(tx, box.id)
            if (!current) throw new BoxConflict('找不到此卡盒')
            // 「設為現在」（closeNow）：截止時間用伺服器鎖住卡盒時的時間，不用瀏覽器的時鐘
            if (body?.closeNow === true) data.closeAt = new Date()

            // 跟目前一樣的時間不算修改（前端可能把沒改的欄位一起送來）
            if (data.openAt && data.openAt.getTime() === current.openAt.getTime()) delete data.openAt
            if (data.closeAt && data.closeAt.getTime() === current.closeAt.getTime()) delete data.closeAt

            if (data.openAt || data.closeAt) {
                const orderCount = await tx.order.count({ where: { boxId: box.id } })
                if (orderCount > 0) {
                    if (data.openAt) throw new BoxConflict('已經有人下單，不能修改開放時間')
                    if (data.closeAt) {
                        const now = Date.now()
                        if (current.allocatedAt || now > current.closeAt.getTime()) {
                            throw new BoxConflict('已經截單，不能修改截止時間；要重新開放請用封存後「重新開團」')
                        }
                        if (data.closeAt.getTime() < now - CLOSE_NOW_TOLERANCE_MS) {
                            throw new BoxConflict('截止時間不能早於現在（已下的預購會被改成加購）；要立即截單請設為現在')
                        }
                        // 「立即截單」：設成剛過去的這一分鐘時，以現在為準，避免最後幾十秒下的預購被算成加購
                        if (data.closeAt.getTime() < now) data.closeAt = new Date(now)
                    }
                }
            }
            if ((data.openAt ?? current.openAt) >= (data.closeAt ?? current.closeAt)) {
                throw new BoxConflict('截止時間必須晚於開放時間', 400)
            }
            if (Object.keys(data).length === 0) throw new BoxConflict('沒有要更新的欄位', 400)

            const updated = await tx.box.update({ where: { id: box.id }, data })
            await tx.auditLog.create({
                data: {
                    shopId: await getCurrentShopId(),
                    boxId: box.id,
                    actorUserId: auth.user.id,
                    actionType: 'BOX_UPDATE',
                    beforeVal: Object.fromEntries(Object.keys(data).map((k) => [k, box[k as keyof typeof data]])),
                    afterVal: data,
                },
            })
            return updated
        })

        // 大廳與卡盒頁快取的名稱 / 時間要更新
        revalidateBox(code)
        return NextResponse.json({ success: true, box: updated })
    } catch (error: any) {
        if (error instanceof BoxConflict) {
            return NextResponse.json({ success: false, error: error.message }, { status: error.status })
        }
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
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
            where: await shopBoxWhere(code),
            select: { id: true, code: true, name: true, releaseDate: true, openAt: true, closeAt: true, status: true },
        })
        if (!box) {
            return NextResponse.json({ success: false, error: '找不到此卡盒' }, { status: 404 })
        }

        const deleted = await prisma.$transaction(async (tx) => {
            // 在交易中再檢查一次，避免檢查後剛好有人下單
            const orders = await tx.order.count({ where: { boxId: box.id } })
            if (orders > 0) return { orders }
            // 先記下露天照片與卡圖，交易成功後清掉 R2 上的檔案（外部網址的卡圖會略過）
            const images = await tx.cardSku.findMany({
                where: { card: { boxId: box.id }, rutenImageUrl: { not: null } },
                select: { rutenImageUrl: true },
            })
            const cardImages = await tx.card.findMany({
                where: { boxId: box.id, imageUrl: { not: null } },
                select: { imageUrl: true },
            })
            const skus = await tx.cardSku.deleteMany({ where: { card: { boxId: box.id } } })
            const cards = await tx.card.deleteMany({ where: { boxId: box.id } })
            await tx.box.delete({ where: { id: box.id } })
            await tx.auditLog.create({
                data: {
                    shopId: await getCurrentShopId(),
                    boxId: box.id,
                    actorUserId: auth.user.id,
                    actionType: 'BOX_DELETE',
                    beforeVal: { ...box, cards: cards.count, skus: skus.count },
                },
            })
            return { cards: cards.count, imageUrls: [...images.map((s) => s.rutenImageUrl), ...cardImages.map((c) => c.imageUrl)] }
        })
        if ('orders' in deleted) {
            return NextResponse.json(
                { success: false, error: `已有 ${deleted.orders} 位玩家下過單，不能刪除，請改用封存` },
                { status: 409 }
            )
        }

        deleteImagesAfterResponse(deleted.imageUrls)
        // 立即過期：不能讓大廳在背景重新產生前繼續顯示已刪除的卡盒（點進去會 404）
        revalidateBox(code, true)
        return NextResponse.json({ success: true, message: `已刪除卡盒 ${code}（${deleted.cards} 張卡）` })
    } catch (error: any) {
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}
