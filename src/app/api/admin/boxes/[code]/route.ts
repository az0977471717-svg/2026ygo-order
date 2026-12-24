import { blockIfBusy } from '@/lib/box/box-busy'
import { isItemMode } from '@/lib/box/category'
import { boxDeleteBlock, deleteBoxCascade, forceDeleteBlock, needsForceDelete, summarizeBoxOrders } from '@/lib/box/box-delete'
import { revalidateLobbyLeftovers } from '@/lib/order/lobby-leftovers'
import { getCurrentShopId, shopBoxWhere, shopSaleWhere } from '@/lib/core/shop'
import { NextResponse } from 'next/server'
import { prisma } from '@/lib/core/prisma'
import { requireAdmin } from '@/lib/core/current-user'
import { revalidateBox } from '@/lib/box/catalog'
import { BoxConflict, lockBox, lockBoxCatalog } from '@/lib/core/box-lock'
import { pendingReturnWhere } from '@/lib/returns/returns'
import { serverErrorMessage } from '@/lib/core/api-error'
import { deleteImagesAfterResponse } from '@/lib/ruten/r2'
import { parseOfficialUrl } from '@/lib/box/official-url'

// 卡盒設定頁用的基本資料（不含卡片與明細），以及刪除 / 結束需要知道的數字
// 販售的欄位（狀態、預購時間⋯）是這盒的單卡預購；沒有單卡預購時 kind = null、status = 'NONE'
// 這盒所有販售導出過露天的品項與張數（刪除型錄時警告：露天上的商品不會一起下架）
// 這盒導出過露天的品項數與現在掛在露天的導出張數（庫存記在品項上；清除導出標記、賣光的不算）
async function rutenExportedOf(boxId: number) {
    const r = await prisma.cardSku.aggregate({
        where: { card: { boxId }, rutenExportedAt: { not: null } },
        _count: { _all: true },
        _sum: { rutenListedQty: true },
    })
    return { items: r._count._all, qty: r._sum.rutenListedQty ?? 0 }
}

export async function GET(_request: Request, { params }: { params: Promise<{ code: string }> }) {
    try {
        const auth = await requireAdmin()
        if ('error' in auth) return auth.error

        const { code } = await params
        const sale = await prisma.sale.findFirst({
            where: await shopSaleWhere(code),
            select: {
                id: true,
                kind: true,
                status: true,
                statusBeforeArchive: true,
                openAt: true,
                closeAt: true,
                allocatedAt: true,
                pricesLockedAt: true,
                leftoverClosedAt: true,
                _count: { select: { orders: true } },
                box: {
                    select: { id: true, code: true, name: true, mode: true, category: true, releaseDate: true, officialUrl: true, coverImageUrl: true, _count: { select: { cards: true } } },
                },
            },
        })
        if (!sale) {
            // 沒有單卡預購（只在型錄或只上露天）：只回卡盒資料
            const found = await prisma.box.findUnique({
                where: await shopBoxWhere(code),
                select: { id: true, code: true, name: true, mode: true, category: true, releaseDate: true, officialUrl: true, coverImageUrl: true, _count: { select: { cards: true } } },
            })
            if (!found) return NextResponse.json({ success: false, error: '找不到此卡盒' }, { status: 404 })
            const { _count, id: boxId, ...info } = found
            const activeStockSale = await prisma.sale.findFirst({
                where: { boxId, kind: 'STOCK', status: { not: 'ARCHIVED' } },
                select: { id: true },
            })
            return NextResponse.json({
                success: true,
                box: {
                    ...info,
                    kind: null,
                    status: 'NONE',
                    statusBeforeArchive: null,
                    openAt: null,
                    closeAt: null,
                    allocatedAt: null,
                    pricesLockedAt: null,
                    leftoverClosedAt: null,
                    cardCount: _count.cards,
                    orderCount: 0,
                    pendingReturns: 0,
                    rutenExport: null,
                    rutenExported: await rutenExportedOf(boxId),
                    activeStockSaleId: activeStockSale?.id ?? null,
                },
            })
        }
        const pendingReturns = await prisma.orderCardTicket.count({
            where: pendingReturnWhere(sale.id),
        })
        // 準備中（不開團）時曾導出露天：公開給玩家前要提醒確認開出張數（露天賣掉的卡要先扣掉）
        const lastRutenExport =
            sale.status === 'DRAFT'
                ? await prisma.auditLog.findFirst({
                      where: { saleId: sale.id, actionType: 'RUTEN_EXPORT' },
                      orderBy: { createdAt: 'desc' },
                      select: { createdAt: true, afterVal: true },
                  })
                : null
        const exportInfo = lastRutenExport?.afterVal as { rows?: number; qty?: number } | null | undefined
        const { _count, box, id: _id, ...saleInfo } = sale
        const { _count: boxCount, id: _boxId, ...boxInfo } = box
        void _id
        const [rutenExported, activeStockSale] = await Promise.all([
            rutenExportedOf(_boxId),
            prisma.sale.findFirst({ where: { boxId: _boxId, kind: 'STOCK', status: { not: 'ARCHIVED' } }, select: { id: true } }),
        ])
        return NextResponse.json({
            success: true,
            box: {
                ...boxInfo,
                ...saleInfo,
                cardCount: boxCount.cards,
                orderCount: _count.orders,
                activeStockSaleId: activeStockSale?.id ?? null,
                pendingReturns,
                rutenExport: lastRutenExport
                    ? { at: lastRutenExport.createdAt, rows: exportInfo?.rows ?? 0, qty: exportInfo?.qty ?? 0 }
                    : null,
                rutenExported,
            },
        })
    } catch (error) {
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
//   截單後不再開放（單卡預購一盒一次）
// 還沒有人下單時（例如準備中）時間都可以自由調整
// 沒有單卡預購的卡盒只能改名稱、發售日、官方商品頁
export async function PATCH(request: Request, { params }: { params: Promise<{ code: string }> }) {
    try {
        const auth = await requireAdmin()
        if ('error' in auth) return auth.error

        const { code } = await params
        const body = await request.json().catch(() => ({}))

        const sale = await prisma.sale.findFirst({ where: await shopSaleWhere(code), include: { box: true } })
        const box = sale?.box ?? (await prisma.box.findUnique({ where: await shopBoxWhere(code) }))
        if (!box) {
            return NextResponse.json({ success: false, error: '找不到此卡盒' }, { status: 404 })
        }
        // 改型錄資料（名稱、發售日、官方網址）：別台正在補參考卡圖 / 匯入時先不能改；預購時間不受影響
        if (body?.name !== undefined || body?.releaseDate !== undefined || body?.officialUrl !== undefined) {
            const blocked = await blockIfBusy(auth.user.shopId, box.id, request)
            if (blocked) return blocked
        }
        if (!sale && (body?.openAt !== undefined || body?.closeAt !== undefined || body?.closeNow !== undefined)) {
            return NextResponse.json({ success: false, error: '這盒沒有單卡預購，沒有預購時間可以改' }, { status: 400 })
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

        // 沒有單卡預購：只改卡盒（型錄）資料
        if (!sale) {
            if (Object.keys(data).length === 0) return NextResponse.json({ success: false, error: '沒有要更新的欄位' }, { status: 400 })
            const before = JSON.parse(JSON.stringify(Object.fromEntries(Object.keys(data).map((k) => [k, (box as Record<string, unknown>)[k]]))))
            const [updatedBox] = await prisma.$transaction([
                prisma.box.update({ where: { id: box.id }, data }),
                prisma.auditLog.create({
                    data: { shopId: await getCurrentShopId(), boxId: box.id, actorUserId: auth.user.id, actionType: 'BOX_UPDATE', beforeVal: before, afterVal: data },
                }),
            ])
            revalidateBox(code)
            return NextResponse.json({ success: true, box: { ...updatedBox, openAt: null, closeAt: null } })
        }

        const updated = await prisma.$transaction(async (tx) => {
            // 鎖住販售：與下單依序執行，「有沒有人下單」「是否已截單」以交易內的最新狀態為準
            const current = await lockBox(tx, sale.id)
            if (!current) throw new BoxConflict('找不到此卡盒')
            // 「設為現在」（closeNow）：截止時間用伺服器鎖住卡盒時的時間，不用瀏覽器的時鐘
            if (body?.closeNow === true) data.closeAt = new Date()

            // 跟目前一樣的時間不算修改（前端可能把沒改的欄位一起送來）
            if (data.openAt && data.openAt.getTime() === current.openAt?.getTime()) delete data.openAt
            if (data.closeAt && data.closeAt.getTime() === current.closeAt?.getTime()) delete data.closeAt

            if (data.openAt || data.closeAt) {
                if (current.status === 'ARCHIVED') {
                    throw new BoxConflict('這次單卡預購已結束，不能修改預購時間')
                }
                const orderCount = await tx.order.count({ where: { saleId: sale.id } })
                if (orderCount > 0) {
                    if (data.openAt) throw new BoxConflict('已經有人下單，不能修改開放時間')
                    if (data.closeAt) {
                        const now = Date.now()
                        if (current.allocatedAt || (current.closeAt && now > current.closeAt.getTime())) {
                            throw new BoxConflict('已經截單，不能修改截止時間（單卡預購一盒一次，截單後不再開放）')
                        }
                        if (data.closeAt.getTime() < now - CLOSE_NOW_TOLERANCE_MS) {
                            throw new BoxConflict('截止時間不能早於現在（已下的預購會被算成截單後下的單）；要立即截單請設為現在')
                        }
                        // 「立即截單」：設成剛過去的這一分鐘時，以現在為準，避免最後幾十秒下的預購被算成加購
                        if (data.closeAt.getTime() < now) data.closeAt = new Date(now)
                    }
                }
            }
            // 兩個時間都有時才檢查先後（現貨沒有預購時間；開團前要兩個都填，公開時檢查）
            const openAt = data.openAt ?? current.openAt
            const closeAt = data.closeAt ?? current.closeAt
            if (openAt && closeAt && openAt >= closeAt) {
                throw new BoxConflict('截止時間必須晚於開放時間', 400)
            }
            if (Object.keys(data).length === 0) throw new BoxConflict('沒有要更新的欄位', 400)

            // 名稱、發售日、官方商品頁是卡盒（型錄）的；預購時間是販售的
            const { openAt: newOpenAt, closeAt: newCloseAt, ...boxData } = data
            const before = { ...box, openAt: sale.openAt, closeAt: sale.closeAt }
            const updatedBox = Object.keys(boxData).length > 0 ? await tx.box.update({ where: { id: box.id }, data: boxData }) : box
            const updatedSale =
                newOpenAt || newCloseAt
                    ? await tx.sale.update({ where: { id: sale.id }, data: { openAt: newOpenAt, closeAt: newCloseAt } })
                    : sale
            await tx.auditLog.create({
                data: {
                    shopId: await getCurrentShopId(),
                    boxId: box.id,
                    saleId: sale.id,
                    actorUserId: auth.user.id,
                    actionType: 'BOX_UPDATE',
                    beforeVal: Object.fromEntries(Object.keys(data).map((k) => [k, before[k as keyof typeof data]])),
                    afterVal: data,
                },
            })
            return { ...updatedBox, openAt: updatedSale.openAt, closeAt: updatedSale.closeAt }
        })

        // 大廳與卡盒頁快取的名稱 / 時間要更新
        revalidateBox(code)
        return NextResponse.json({ success: true, box: updated })
    } catch (error) {
        if (error instanceof BoxConflict) {
            return NextResponse.json({ success: false, error: error.message }, { status: error.status })
        }
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}

// 刪除卡盒（給建錯卡盒用）：只限從來沒有人下過單的卡盒，連卡片與品項一起刪除
// body: { confirmCode } 需與卡盒代號相同，避免誤刪
// 有訂單（就算全部取消）的卡盒不能刪除，請改用「結束這次預購」，保留號碼牌與帳務紀錄
// 強制刪除（給測試資料用，只限管理員）：body 帶 force: true 與 reason；只給一般刪除會擋下的型錄（lib/box/box-delete needsForceDelete），
// 兩個安全閥（forceDeleteBlock）：有未結清的退款／補收、已結帳超過 3 位群友一律擋下；原因與影響摘要寫進操作紀錄
export async function DELETE(request: Request, { params }: { params: Promise<{ code: string }> }) {
    try {
        const auth = await requireAdmin()
        if ('error' in auth) return auth.error

        const { code } = await params
        const body = await request.json().catch(() => ({}))

        // 以卡盒為準：還沒有販售的卡盒（選卡盒精靈做到一半）也能刪
        const found = await prisma.box.findUnique({
            where: await shopBoxWhere(code),
            select: {
                id: true,
                code: true,
                name: true,
                releaseDate: true,
                mode: true,
                // 預購的時間與狀態（刪除擋不擋看預購；群內現貨有訂單時由訂單摘要擋下）
                sales: { where: { kind: 'PREORDER' }, take: 1, select: { id: true, openAt: true, closeAt: true, status: true } },
            },
        })
        if (!found) {
            return NextResponse.json({ success: false, error: '找不到此卡盒' }, { status: 404 })
        }
        // 確認：卡盒輸入代號；周邊型錄的代號是系統自動給、畫面上不顯示，改輸入型錄名稱
        const itemMode = isItemMode(found)
        const confirmed = itemMode ? typeof body?.confirmName === 'string' && body.confirmName.trim() === found.name.trim() : body?.confirmCode === code
        if (!confirmed) {
            return NextResponse.json({ success: false, error: itemMode ? '確認名稱不符' : '確認代號不符' }, { status: 400 })
        }
        const blocked = await blockIfBusy(auth.user.shopId, found.id, request)
        if (blocked) return blocked
        const { sales, ...boxInfo } = found
        const sale = sales[0] ?? null
        const box = { ...boxInfo, openAt: sale?.openAt ?? null, closeAt: sale?.closeAt ?? null, status: sale?.status ?? null }

        const withOrders = body?.withOrders === true
        const force = body?.force === true
        const reason = typeof body?.reason === 'string' ? body.reason.trim() : ''
        if (force && !reason) return NextResponse.json({ success: false, error: '強制刪除要填寫原因' }, { status: 400 })
        if (reason.length > 200) return NextResponse.json({ success: false, error: '原因限 200 字' }, { status: 400 })
        const shopId = await getCurrentShopId()
        const deleted = await prisma.$transaction(async (tx) => {
            // 鎖住卡盒和它每次販售（下單、定版也鎖販售列），交易中再檢查一次，避免檢查後剛好有人下單或按了定版
            await lockBoxCatalog(tx, box.id)
            const summary = await summarizeBoxOrders(tx, shopId, box.id)
            if (force) {
                // 一般刪除就能刪的型錄不走強制，避免繞過「連同訂單一起刪除」的確認
                if (!needsForceDelete(summary)) return { blocked: '這個型錄不用強制刪除，請用一般刪除', status: 400 }
                const valve = forceDeleteBlock(summary)
                if (valve) return { blocked: valve, status: 409 }
            } else {
                const why = boxDeleteBlock({ ...summary, withOrders })
                if (why) return { blocked: why, status: 409 }
            }
            const result = await deleteBoxCascade(tx, box.id)
            await tx.auditLog.create({
                data: {
                    shopId,
                    boxId: box.id,
                    saleId: sale?.id ?? null,
                    actorUserId: auth.user.id,
                    actionType: 'BOX_DELETE',
                    // 連同訂單刪除時留下摘要（誰、幾張號碼牌），操作紀錄不跟著刪，事後查得到
                    // 群友只存 id 不存名稱：顯示時再查，清除個資後就只看得到「已刪除會員 #xxxx」
                    beforeVal: {
                        ...box,
                        cards: result.cards,
                        skus: result.skus,
                        ...(summary.orders > 0
                            ? { orders: { playerIds: summary.playerIds, count: summary.orders, tickets: summary.tickets, activeTickets: summary.activeTickets, pendingReturns: summary.pendingReturns, adjustments: summary.adjustments } }
                            : {}),
                        ...(force
                            ? {
                                  force: true,
                                  reason,
                                  checkedOutPlayers: summary.checkedOutPlayers,
                                  checkedOutTotal: summary.checkedOutTotal,
                                  rutenListedQty: summary.rutenListedQty,
                                  rutenSoldQty: summary.rutenSoldQty,
                              }
                            : {}),
                    },
                },
            })
            return { cards: result.cards, orders: summary.orders, imageUrls: result.imageUrls }
        })
        if ('blocked' in deleted) {
            return NextResponse.json({ success: false, error: deleted.blocked }, { status: deleted.status })
        }

        deleteImagesAfterResponse(deleted.imageUrls, found.id)
        // 立即過期：不能讓大廳在背景重新產生前繼續顯示已刪除的卡盒（點進去會 404）；大廳現貨區的張數也一起更新
        revalidateBox(code, true)
        revalidateLobbyLeftovers()
        return NextResponse.json({
            success: true,
            message: `已${force ? '強制' : ''}刪除${itemMode ? `周邊型錄「${found.name}」` : `型錄 ${code}`}（${deleted.cards} ${itemMode ? '項商品' : '張卡'}${deleted.orders > 0 ? `，連同 ${deleted.orders} 位群友的訂單` : ''}）`,
        })
    } catch (error) {
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}
