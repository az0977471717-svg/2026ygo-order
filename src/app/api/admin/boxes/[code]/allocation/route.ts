import { republishBlock } from '@/lib/order/republish-rules'
import { pendingReturnWhere } from '@/lib/returns/returns'
import { getCurrentShopId, shopSaleWhere } from '@/lib/core/shop'
import { NextResponse } from 'next/server'
import { prisma } from '@/lib/core/prisma'
import { requireStaff } from '@/lib/core/current-user'
import { revalidateBox } from '@/lib/box/catalog'
import { BoxConflict, lockSaleInBox } from '@/lib/core/box-lock'
import { groupIdsBy } from '@/lib/core/group-ids'
import { fillAfterIncrease } from '@/lib/order/leftover'
import { loadInventory, type InventoryItem } from '@/lib/inventory/inventory'
import { available } from '@/lib/inventory/inventory-math'
import type { Prisma } from '@/generated/prisma/client'
import { activeBuyerInSaleWhere } from '@/lib/members/disabled-where'
import { serverErrorMessage } from '@/lib/core/api-error'

const MAX_PULLED = 999

// 開出張數被其他人搶先改過：conflicts 是那幾項目前的張數（畫面用來更新那幾列）
class PulledConflict extends BoxConflict {
    constructor(
        message: string,
        public conflicts: { skuId: number; pulledQty: number | null; prefilled: boolean }[]
    ) {
        super(message)
    }
}
const MAX_REASON = 200

// 調低開出張數被擋下的提示：差額是已賣掉的卡（共用池：露天掛著不算），群內現貨賣出的可以代為退卡收回，露天已賣的收不回來
async function shortMessage(tx: Prisma.TransactionClient, short: InventoryItem[]) {
    const names = await tx.cardSku.findMany({
        where: { id: { in: short.map((s) => s.skuId) } },
        select: { id: true, rarity: true, card: { select: { cardNumber: true } } },
    })
    const label = (skuId: number) => {
        const n = names.find((x) => x.id === skuId)
        return n ? `${n.card.cardNumber} ${n.rarity}` : `#${skuId}`
    }
    const lines = short.map((s) => {
        const lack = -available(s)
        // 先算群內現貨賣掉的（可以代為退卡收回），再算扣減過的（剩卡損耗），剩下的是露天已賣
        const shop = Math.min(lack, s.shop)
        const lost = Math.min(lack - shop, s.lost)
        const gone = lack - shop - lost
        const parts = [
            shop > 0 && `${shop} 張已在群內現貨賣出（要收回請先代為退卡）`,
            lost > 0 && `${lost} 張已在庫存扣減過（壞了、遺失），不用再調低開出張數`,
            gone > 0 && `${shop + lost > 0 ? '另外 ' : ''}${gone} 張已在露天賣出、收不回來（要處理瑕疵卡，請先代為退卡選「不遞補」再調低）`,
        ].filter(Boolean)
        return `${label(s.skuId)}：調低後庫存會變成 ${available(s)}，${parts.join('；')}`
    })
    return `以下品項不能調低：${lines.join('。')}`
}

// 儲存開盒實際開出張數（可多次儲存）
// body: { items: [{ skuId: number, pulledQty: number | null, prefilled?: boolean }], reason?: string }
// prefilled：這個張數是一鍵預填的、還沒確認（開盒配卡頁標黃色，露天導出前提醒）；手動填或確認後送 false
// expected：載入時看到的開出張數（null = 未填；沒帶 = 舊版頁面，不比對）。和目前的不同代表有人剛改過：
// 整批不存、回 409，conflicts 帶那幾項目前的張數，畫面只更新那幾列（兩人同時填不會無聲蓋掉對方）
// 公布配卡後調低開出張數（例如剩卡從其他管道賣出、或發現張數填錯）：每個調低的品項記一筆 PULLED_QTY_DECREASE 紀錄
// 只有影響到排隊的群友（這個品項還有沒配到的有效號碼牌）時才必須填寫原因，他們在「我的訂單」看得到；
// 只是剩卡變少、沒人排隊時不用填（紀錄照寫，給後台查）
// 調到比已配張數還少（超配）是允許的：之後代為退卡只補缺口（lib/returns），調回來也只補「開出 − 已配」的空位
// 公布配卡後調高開出張數：增加的卡先依號碼牌補給還在排隊的群友（與追加開盒相同，lib/order/leftover fillAfterIncrease），
// 剩下的才變剩卡；有補到人時記一筆 PULLED_QTY_INCREASE_FILL
// 調低後這盒的庫存（lib/inventory）不能變負數：露天已賣、群內現貨賣掉的卡已經不在手上（掛在露天的不算）

export async function PUT(request: Request, { params }: { params: Promise<{ code: string }> }) {
    try {
        const auth = await requireStaff()
        if ('error' in auth) return auth.error

        const { code } = await params
        const body = await request.json()
        if (!Array.isArray(body?.items)) {
            return NextResponse.json({ success: false, error: '缺少 items' }, { status: 400 })
        }

        const items: { skuId: number; pulledQty: number | null; prefilled: boolean; expected?: number | null }[] = []
        for (const item of body.items) {
            const skuId = Number(item?.skuId)
            const pulledQty = item?.pulledQty === null ? null : Number(item?.pulledQty)
            if (
                !Number.isInteger(skuId) ||
                (pulledQty !== null && (!Number.isInteger(pulledQty) || pulledQty < 0 || pulledQty > MAX_PULLED))
            ) {
                return NextResponse.json(
                    { success: false, error: `開出張數需為 0 ~ ${MAX_PULLED} 的整數` },
                    { status: 400 }
                )
            }
            const expected = item?.expected === undefined ? undefined : item.expected === null ? null : Number(item.expected)
            if (expected !== undefined && expected !== null && !Number.isInteger(expected)) {
                return NextResponse.json({ success: false, error: '參數錯誤' }, { status: 400 })
            }
            // 沒填張數就沒有「預填」可言
            items.push({ skuId, pulledQty, prefilled: pulledQty !== null && item?.prefilled === true, expected })
        }

        const reason = typeof body?.reason === 'string' ? body.reason.trim() : ''
        if (reason.length > MAX_REASON) {
            return NextResponse.json({ success: false, error: `原因限 ${MAX_REASON} 字` }, { status: 400 })
        }

        const found = await prisma.sale.findFirst({ where: await shopSaleWhere(code), select: { id: true, boxId: true } })
        if (!found) {
            return NextResponse.json({ success: false, error: '找不到此卡盒' }, { status: 404 })
        }

        const { decreased, promotedCount } = await prisma.$transaction(async (tx) => {
            // 鎖住卡盒：與公布配卡、剩卡加購依序執行，「是否已公布」與原本的張數都以交易內讀到的為準
            const current = await lockSaleInBox(tx, found.id, found.boxId)
            if (!current) throw new BoxConflict('找不到此卡盒')
            if (current.status === 'ARCHIVED') throw new BoxConflict('這盒的單卡預購已結束，無法修改配卡')

            const skuIds = [...new Set(items.map((i) => i.skuId))]
            // 同一個品項出現兩次（兩個張數）會不知道以哪個為準：直接擋下
            if (skuIds.length !== items.length) throw new BoxConflict('同一個品項重複出現，請重新整理後再試', 400)
            const skus = await tx.saleItem.findMany({
                where: { saleId: found.id, skuId: { in: skuIds } },
                select: { skuId: true, pulledQty: true, pulledQtyPrefilled: true },
            })
            if (skus.length !== skuIds.length) throw new BoxConflict('包含不屬於此卡盒的品項')
            const before = new Map(skus.map((s) => [s.skuId, s.pulledQty]))
            // 有人剛改過（目前張數和載入時看到的不同）：整批不存，回傳最新張數讓畫面更新那幾列
            const changed = items.filter((i) => i.expected !== undefined && (before.get(i.skuId) ?? null) !== i.expected)
            if (changed.length > 0) {
                const names = await tx.cardSku.findMany({
                    where: { id: { in: changed.map((c) => c.skuId) } },
                    select: { id: true, rarity: true, card: { select: { cardNumber: true } } },
                })
                const label = (skuId: number) => {
                    const n = names.find((x) => x.id === skuId)
                    return n ? `${n.card.cardNumber} ${n.rarity}` : `#${skuId}`
                }
                const show = (q: number | null | undefined) => (q === null || q === undefined ? '未填' : `${q} 張`)
                throw new PulledConflict(
                    `以下品項剛被其他人改過，這次沒有儲存：${changed
                        .map((c) => `${label(c.skuId)}（你看到：${show(c.expected)}，現在：${show(before.get(c.skuId))}）`)
                        .join('、')}`,
                    changed.map((c) => ({
                        skuId: c.skuId,
                        pulledQty: before.get(c.skuId) ?? null,
                        prefilled: skus.find((s) => s.skuId === c.skuId)?.pulledQtyPrefilled ?? false,
                    }))
                )
            }

            // 公布後調低（含清空）開出張數
            const decreased = current.allocatedAt
                ? items.filter(({ skuId, pulledQty }) => {
                      const old = before.get(skuId) ?? null
                      return old !== null && (pulledQty === null || pulledQty < old)
                  })
                : []
            // 影響到排隊的群友（這些品項還有沒配到的有效號碼牌）才要填原因
            if (decreased.length > 0 && !reason) {
                const waiting = await tx.orderCardTicket.findFirst({
                    where: { status: 'ACTIVE', isAllocated: false, skuId: { in: decreased.map((d) => d.skuId) }, order: { saleId: found.id } },
                    select: { id: true },
                })
                if (waiting) throw new BoxConflict('調低的品項有群友在排隊，必須填寫原因（他們看得到）')
            }

            // 同一個張數的品項合併成一次 updateMany，品項很多時也只需要少數幾次查詢
            const byQty = groupIdsBy(items, (i) => i.pulledQty, (i) => i.skuId)
            for (const [pulledQty, ids] of byQty) {
                await tx.saleItem.updateMany({ where: { saleId: found.id, skuId: { in: ids } }, data: { pulledQty } })
            }
            for (const prefilled of [true, false]) {
                const ids = items.filter((i) => i.prefilled === prefilled).map((i) => i.skuId)
                if (ids.length > 0) {
                    await tx.saleItem.updateMany({ where: { saleId: found.id, skuId: { in: ids } }, data: { pulledQtyPrefilled: prefilled } })
                }
            }

            if (decreased.length > 0) {
                const shopId = await getCurrentShopId()
                await tx.auditLog.createMany({
                    data: decreased.map(({ skuId, pulledQty }) => ({
                        shopId,
                        boxId: found.boxId,
                        saleId: found.id,
                        actorUserId: auth.user.id,
                        actionType: 'PULLED_QTY_DECREASE',
                        skuId,
                        beforeVal: { pulledQty: before.get(skuId) ?? null },
                        afterVal: { pulledQty, reason },
                    })),
                })
            }
            // 調低後這盒的庫存不能變負數（露天已賣、群內現貨賣掉的卡已經不在手上；露天掛著的不算）：寫完重算，小於 0 就整批不存
            // 在交易裡重算：公布後調低會抵掉指定不遞補（PULLED_QTY_DECREASE 紀錄剛寫入），剩卡照最新規則算
            const lowered = items.filter(({ skuId, pulledQty }) => {
                const old = before.get(skuId) ?? null
                return old !== null && (pulledQty === null || pulledQty < old)
            })
            if (lowered.length > 0) {
                const { items: stock } = await loadInventory(tx, found.boxId, lowered.map((l) => l.skuId))
                const short = [...stock.values()].filter((s) => available(s) < 0)
                if (short.length > 0) throw new BoxConflict(await shortMessage(tx, short))
            }

            // 公布後調高：增加的卡先補給排隊的群友
            const increased = current.allocatedAt
                ? new Map(
                      items
                          .filter(({ skuId, pulledQty }) => pulledQty !== null && pulledQty > (before.get(skuId) ?? 0))
                          .map(({ skuId, pulledQty }) => [skuId, (pulledQty ?? 0) - (before.get(skuId) ?? 0)])
                  )
                : new Map<number, number>()
            const promoted = await fillAfterIncrease(tx, found.id, increased)
            if (promoted.length > 0) {
                await tx.auditLog.create({
                    data: {
                        shopId: await getCurrentShopId(),
                        boxId: found.boxId,
                        saleId: found.id,
                        actorUserId: auth.user.id,
                        actionType: 'PULLED_QTY_INCREASE_FILL',
                        beforeVal: { pulledQty: Object.fromEntries([...increased.keys()].map((id) => [id, before.get(id) ?? null])) },
                        afterVal: { increased: Object.fromEntries(increased), promoted },
                        ticketIds: promoted.flatMap((p) => p.ticketIds),
                    },
                })
            }
            return { decreased: decreased.length, promotedCount: promoted.reduce((sum, p) => sum + p.ticketIds.length, 0) }
        })

        if (promotedCount > 0) revalidateBox(code)
        return NextResponse.json({
            success: true,
            decreased,
            promoted: promotedCount,
            message: promotedCount > 0 ? `已儲存。調高的張數先補給排隊的群友 ${promotedCount} 張，剩下的變成庫存。` : '已儲存',
        })
    } catch (error) {
        if (error instanceof PulledConflict) {
            return NextResponse.json({ success: false, error: error.message, conflicts: error.conflicts }, { status: 409 })
        }
        if (error instanceof BoxConflict) {
            return NextResponse.json({ success: false, error: error.message }, { status: error.status })
        }
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}

// 公布配卡結果：每個品項依號碼牌由小到大（同號碼牌再依明細 id），前「開出張數」張標記為已配到，其餘為未配到
// 可重複公布（例如發現張數填錯），每次都會依目前的開出張數重新計算
export async function POST(request: Request, { params }: { params: Promise<{ code: string }> }) {
    try {
        const auth = await requireStaff()
        if ('error' in auth) return auth.error

        const { code } = await params
        const found = await prisma.sale.findFirst({ where: await shopSaleWhere(code), select: { id: true, boxId: true } })
        if (!found) {
            return NextResponse.json({ success: false, error: '找不到此卡盒' }, { status: 404 })
        }

        // 鎖住卡盒後，在同一個交易裡檢查「沒人結帳」、讀取號碼牌並重新計算，
        // 避免檢查完到寫入之間有人結帳（結帳也會先鎖卡盒，會等公布完成後才進行）
        const { demand, allocated, revokedLinks } = await prisma.$transaction(
            async (tx) => {
                const current = await lockSaleInBox(tx, found.id, found.boxId)
                if (!current) throw new BoxConflict('找不到此卡盒')
                // 公布會把狀態改成配卡中，封存的卡盒不能公布（否則等於偷偷重新開團）
                if (current.status === 'ARCHIVED') throw new BoxConflict('這盒的單卡預購已結束，無法修改配卡')
                // 準備中（沒有公開給群友）的卡盒不能公布：公布會把狀態改成配卡中，卡盒會出現在大廳並開放剩卡加購
                // 只上露天、不開團的卡盒填好開出張數後直接到露天上架導出
                if (current.status === 'DRAFT') {
                    throw new BoxConflict('這盒還沒公開給群友，請先到預購設定公開；若不開團、只上露天，請從後台點這盒的「露天・庫存」')
                }
                if (!current.closeAt || new Date() <= current.closeAt) throw new BoxConflict('尚未截單，無法公布配卡結果')
                // 已有玩家結帳時，重新計算可能改到已結帳的卡，因此不允許重新公布
                const checkedOut = await tx.order.count({ where: { saleId: found.id, checkedOutAt: { not: null } } })
                if (checkedOut > 0) throw new BoxConflict(`已有 ${checkedOut} 位玩家結帳，無法重新公布配卡結果`)
                // 公布後已有退卡、遞補、剩卡購買等變動：重排會打亂，不給重新公布（lib/order/republish-rules）
                if (current.allocatedAt) {
                    const since = current.allocatedAt
                    const [pendingReturns, returnedAfterPublish, addedAfterPublish, rutenItems] = await Promise.all([
                        tx.orderCardTicket.count({ where: pendingReturnWhere(found.id) }),
                        tx.orderCardTicket.count({ where: { status: 'CANCELLED', cancelledAt: { gt: since }, order: { saleId: found.id } } }),
                        tx.orderCardTicket.count({ where: { status: 'ACTIVE', isAllocated: true, allocatedAt: { gt: since }, order: { saleId: found.id } } }),
                        tx.cardSku.count({ where: { saleItems: { some: { saleId: found.id } }, OR: [{ rutenSoldQty: { gt: 0 } }, { leftoverLostQty: { gt: 0 } }, { tickets: { some: { status: 'ACTIVE', order: { sale: { kind: 'SHOP' } } } } }] } }),
                    ])
                    const blocked = republishBlock({ published: true, pendingReturns, returnedAfterPublish, addedAfterPublish, rutenItems })
                    if (blocked) throw new BoxConflict(blocked)
                }

                const cards = await tx.card.findMany({
                    where: { boxId: found.boxId },
                    include: {
                        skus: {
                            include: {
                                saleItems: { where: { saleId: found.id }, select: { pulledQty: true } },
                                tickets: {
                                    // 停用的會員不配卡（號碼牌保留、維持未配到，重新核准後可遞補）
                                    where: { status: 'ACTIVE', order: { saleId: found.id, ...activeBuyerInSaleWhere(found.id) } },
                                    orderBy: [{ ticketNo: 'asc' }, { id: 'asc' }],
                                    select: { id: true },
                                },
                            },
                        },
                    },
                })

                const winnerIds: number[] = []
                const missing: string[] = []
                let demand = 0
                for (const card of cards) {
                    for (const sku of card.skus) {
                        if (sku.tickets.length === 0) continue
                        demand += sku.tickets.length
                        const pulledQty = sku.saleItems[0]?.pulledQty ?? null
                        if (pulledQty === null) {
                            missing.push(`${card.cardNumber} ${sku.rarity}`)
                            continue
                        }
                        winnerIds.push(...sku.tickets.slice(0, pulledQty).map((t) => t.id))
                    }
                }
                if (missing.length > 0) {
                    throw new BoxConflict(`以下有人預購的品項尚未填開出張數：${missing.join('、')}`, 400)
                }

                const now = new Date()
                // 先把整盒的有效號碼牌設為未配到，再把配到的設為已配到；status 改為 ALLOCATING 後玩家無法再下單或取消
                await tx.orderCardTicket.updateMany({
                    where: { status: 'ACTIVE', order: { saleId: found.id } },
                    data: { isAllocated: false, allocatedAt: null },
                })
                await tx.orderCardTicket.updateMany({ where: { id: { in: winnerIds } }, data: { isAllocated: true, allocatedAt: now } })
                // 配到的人和張數重新計算了，舊的分卡分組連結（名單與編號）對不上 → 全部停用，要重新產生
                const revokedLinks = await tx.pickLink.deleteMany({ where: { saleId: found.id } })
                await tx.sale.update({ where: { id: found.id }, data: { status: 'ALLOCATING', allocatedAt: now } })
                await tx.auditLog.create({
                    data: {
                        shopId: await getCurrentShopId(),
                        boxId: found.boxId,
                        saleId: found.id,
                        actorUserId: auth.user.id,
                        actionType: 'ALLOCATION_PUBLISH',
                        beforeVal: { status: current.status, allocatedAt: current.allocatedAt },
                        afterVal: { status: 'ALLOCATING', allocatedAt: now, demand, allocated: winnerIds.length },
                        ticketIds: winnerIds,
                    },
                })
                return { demand, allocated: winnerIds.length, revokedLinks: revokedLinks.count }
            },
            // 號碼牌很多時讀取與計算需要多一點時間
            { timeout: 20000 }
        )

        // 卡盒狀態變成配卡中（剩卡加購），清除大廳與卡盒頁快取
        revalidateBox(code)
        return NextResponse.json({
            success: true,
            message:
                `配卡結果已公布：預購 ${demand} 張，配到 ${allocated} 張，未配到 ${demand - allocated} 張` +
                (revokedLinks > 0 ? '\n原本的分卡分組連結已失效，請到分卡清單重新產生。' : ''),
        })
    } catch (error) {
        if (error instanceof BoxConflict) {
            return NextResponse.json({ success: false, error: error.message }, { status: error.status })
        }
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}
