import 'server-only'

import { getCurrentShopId } from '@/lib/core/shop'
import { Prisma } from '@/generated/prisma/client'
import { prisma } from '@/lib/core/prisma'
import { getBoxPhase, isBoxOrderable, type BoxPhase } from '@/lib/box/box-status'
import { sellableLeftovers } from '@/lib/inventory/inventory'
import { lockBox } from '@/lib/core/box-lock'
import { submissionItemsKey } from '@/lib/order/submission'
import type { OrderItem } from '@/lib/order/order-items'
import { UserFacingError } from '@/lib/core/user-facing-error'

// 下單共用（只在伺服器端使用）：群友自己下單（/api/order）與管理員代加剩卡（/api/admin/boxes/[code]/proxy-order）
// 兩邊規則完全相同：鎖玩家 → 鎖卡盒 → 確認階段與品項 → 剩卡檢查張數與定價 → 建立號碼牌
// - 預購 / 加購（截單後到配卡公布前）：號碼牌接續往後排，配卡時依號碼牌分配
// - 剩卡加購（配卡公布後）：只能買有剩的張數，買到即算配到
// 管理員代加只限剩卡加購（leftoverOnly）：公布配卡前代下單等於替人搶號碼牌，不開放
// 群內剩卡加購關閉（boxes.leftover_closed_at，例如剩卡轉上露天）時，群友不能自己買剩卡；管理員代加不受影響
// 冪等：帶 submissionKey 時，同一個 key 只建立一次號碼牌（order_submissions），
// 網路斷線後重送會直接回傳第一次的結果，不會重複下單，也不會因為卡盒階段已經變了而誤報失敗

export { MAX_QTY_PER_SKU, parseOrderItems, type OrderItem } from './order-items'

export type PlaceOrderResult = { phase: BoxPhase; ticketNo: number; createdCount: number; afterCheckout: boolean; replayed: boolean }

// 交易中的商業規則錯誤：訊息直接給使用者看
export class OrderConflict extends UserFacingError {
    constructor(
        message: string,
        public status: 400 | 403 | 404 | 409 = 409
    ) {
        super(message)
    }
}

export async function placeOrder(input: {
    userId: string // 下單的群友
    saleId: number // 販售 id（sales.id）
    items: OrderItem[]
    actorUserId: string // 操作的人：群友自己，或代加的管理員
    leftoverOnly?: boolean
    byAdmin?: boolean // 管理員代加（不看操作的人是不是本人：管理員也可能替自己代加）
    submissionKey?: string | null // 冪等鍵（lib/order/submission）；null = 舊版頁面沒帶，照舊下單
}): Promise<PlaceOrderResult> {
    const { userId, saleId, items, actorUserId, leftoverOnly, byAdmin = false, submissionKey = null } = input
    const itemsKey = submissionItemsKey(items)
    const replay = (tx: Prisma.TransactionClient | typeof prisma) =>
        submissionKey ? findSubmission(tx, submissionKey, { userId, saleId, itemsKey }) : Promise.resolve(null)

    // 重送：第一次已經成功，直接回傳當時的結果（不再檢查卡盒階段，第一次送出時已經檢查過）
    let result = await replay(prisma)
    if (!result) {
        try {
            result = await createOrder()
        } catch (error) {
            // 同一個 key 同時送出兩次：後到的那筆寫入 key 時撞到唯一鍵、整筆交易取消，改回傳先完成的那筆
            const winner = submissionKey && isUniqueViolation(error) ? await replay(prisma) : null
            if (!winner) throw error
            result = winner
        }
    }
    // 重送也記一筆（可以看出誰的網路常斷、冪等擋了幾次）；記錄失敗不影響回傳結果
    if (result.replayed) {
        const { ticketNo, phase } = result
        await Promise.all([getCurrentShopId(), prisma.sale.findUnique({ where: { id: saleId }, select: { boxId: true } })])
            .then(([shopId, sale]) =>
                prisma.auditLog.create({
                    data: {
                        shopId,
                        boxId: sale?.boxId ?? null,
                        saleId,
                        actorUserId,
                        targetUserId: userId,
                        actionType: 'ORDER_RESUBMIT',
                        afterVal: { ticketNo, phase, submissionKey, byAdmin },
                    },
                })
            )
            .catch((e) => console.error('記錄重送下單失敗', e))
    }
    return result

    async function createOrder(): Promise<PlaceOrderResult> {
        // 只能下目前這家店的卡盒
        const sale = await prisma.sale.findFirst({
            where: { id: saleId, box: { shopId: await getCurrentShopId() } },
            include: { box: { select: { shopId: true } } },
        })
        if (!sale) throw new OrderConflict('找不到此卡盒', 404)
        const phase = getBoxPhase(sale)
        if (phase === 'CLOSED') throw new OrderConflict('已截單，店長正在開盒配卡；公布配卡後才能買現貨')
        if (phase === 'LEFTOVER' && sale.leftoverClosedAt && !byAdmin) {
            throw new OrderConflict('群內現貨加購已停止，請重新整理')
        }
        if (!isBoxOrderable(sale, undefined, { byAdmin })) throw new OrderConflict('此卡盒目前不開放下單')
        if (leftoverOnly && phase !== 'LEFTOVER') throw new OrderConflict('公布配卡後才能代加現貨')
        // 預購自己的剩卡群友不能買了（2026-12 改由群內現貨賣，lib/shop/place-shop-order）；只剩管理員代加，2c 改到群內現貨
        if (phase === 'LEFTOVER' && !byAdmin) throw new OrderConflict('現貨改成群內現貨販售，請重新整理')
        const isLeftover = phase === 'LEFTOVER'
        const skuIds = [...new Set(items.map((i) => i.skuId))]

        return prisma.$transaction(async (tx) => {
            // 先鎖住玩家（共享鎖，同一玩家可以同時下多盒）再鎖卡盒，順序與清除個資相同（先玩家、後卡盒），不會互相卡住
            // 確認送出期間沒有被停用或清除個資；身分看玩家在這個卡盒所屬店家的成員資料（同時鎖住使用者與成員兩列）
            const [player] = await tx.$queryRaw<{ status: string }[]>`
                SELECT m.status FROM users u
                JOIN shop_members m ON m.user_id = u.id AND m.shop_id = ${sale.box.shopId}
                WHERE u.id = ${userId}
                FOR SHARE`
            if (!player) throw new OrderConflict('找不到此會員', 404)
            if (player.status !== 'APPROVED') {
                throw new OrderConflict(byAdmin ? '這位會員不是已核准的狀態，無法代加' : '帳號目前無法預購，請重新整理')
            }

            // 鎖住卡盒：與公布配卡、結帳、刪除卡片依序執行，並確認階段在送出期間沒有變（例如剛好重新公布配卡）
            const current = await lockBox(tx, sale.id)
            // 鎖住卡盒後再確認一次：同一個 key 的另一次送出可能剛好在等鎖期間完成
            const previous = await replay(tx)
            if (previous) return previous
            if (!current || !isBoxOrderable(current, undefined, { byAdmin }) || getBoxPhase(current) !== phase) {
                throw new OrderConflict(
                    current && isLeftover && current.leftoverClosedAt && !byAdmin
                        ? '群內現貨加購已停止，請重新整理'
                        : '卡盒狀態剛剛有變動，請重新整理後再送出'
                )
            }

            // 所有品項必須是這次販售有賣的（開團時沒勾的卡沒有販售品項）；鎖住卡盒後才檢查，避免檢查後品項剛好被刪除
            const validSkuCount = await tx.saleItem.count({
                where: { saleId: sale.id, skuId: { in: skuIds } },
            })
            if (validSkuCount !== skuIds.length) {
                throw new OrderConflict('有品項已經不在這個卡盒（可能剛被移除），請重新整理後再選')
            }

            if (isLeftover && current.leftoverClosedAt && !byAdmin) {
                throw new OrderConflict('群內現貨加購已停止，請重新整理')
            }
            if (isLeftover) {
                // 鎖住這些品項，多人同時搶剩卡時依序處理，避免超賣
                await tx.$queryRaw`SELECT id FROM sale_items WHERE sale_id = ${sale.id} AND sku_id IN (${Prisma.join(skuIds)}) FOR UPDATE`
                // 定版後還沒定價的剩卡不能買：買了會結不了帳，要等管理員定價
                if (current.pricesLockedAt) {
                    const priced = await tx.saleItem.count({ where: { saleId: sale.id, skuId: { in: skuIds }, referencePrice: { not: null } } })
                    const unpriced = skuIds.length - priced
                    if (unpriced > 0) throw new OrderConflict('有品項尚未定價，等店長定價後才能購買，請重新整理')
                }
                const leftovers = await sellableLeftovers(tx, sale.id, skuIds)
                for (const { skuId, qty } of items) {
                    const left = leftovers.get(skuId) ?? 0
                    if (qty > left) {
                        throw new OrderConflict(left > 0 ? `有品項現貨只剩 ${left} 張，請重新整理後再選` : '有品項已經沒有現貨了，請重新整理')
                    }
                }
            }

            // upsert 避免同一玩家同時送出時撞到 (saleId, userId) 唯一鍵
            const order = await tx.order.upsert({
                where: { saleId_userId_round: { saleId: sale.id, userId, round: 1 } },
                update: {},
                create: { saleId: sale.id, userId },
            })

            // 這次送出取得一個新號碼牌（原子遞增，多人同時送出也不會拿到同一號）
            const { ticketSeq } = await tx.sale.update({
                where: { id: sale.id },
                data: { ticketSeq: { increment: 1 } },
                select: { ticketSeq: true },
            })

            // 每一張卡一筆明細，同一次送出的卡共用同一個號碼牌；剩卡加購的卡直接算配到（記下配到的時間）
            const allocatedAt = isLeftover ? new Date() : null
            const ticketsData = items.flatMap(({ skuId, qty }) =>
                Array.from({ length: qty }, () => ({
                    orderId: order.id,
                    skuId,
                    ticketNo: ticketSeq,
                    status: 'ACTIVE',
                    isAllocated: isLeftover,
                    allocatedAt,
                }))
            )
            const result = await tx.orderCardTicket.createMany({ data: ticketsData })

            // 已結帳的玩家買剩卡：原本的結帳維持不變（已付的卡仍鎖定、不能退），
            // 新買的剩卡另外「補結帳」（/api/box/[code]/checkout），金額記成一筆補繳
            const afterCheckout = isLeftover && !!order.checkedOutAt
            // 每次下單都記一筆（預購 / 加購記「下單」，剩卡記「買剩卡」），兩種都永久保留（lib/audit/retention）
            await tx.auditLog.create({
                data: {
                    shopId: sale.box.shopId,
                    boxId: sale.boxId,
                    saleId: sale.id,
                    actorUserId,
                    targetUserId: userId,
                    actionType: isLeftover ? 'LEFTOVER_PURCHASE' : 'ORDER_PLACE',
                    afterVal: isLeftover
                        ? { ticketNo: ticketSeq, items, afterCheckout, byAdmin, submissionKey }
                        : { ticketNo: ticketSeq, phase, items, submissionKey },
                },
            })
            if (submissionKey) {
                await tx.orderSubmission.create({
                    data: { key: submissionKey, orderId: order.id, itemsKey, phase, ticketNo: ticketSeq, ticketCount: result.count, afterCheckout },
                })
            }
            return { phase, ticketNo: ticketSeq, createdCount: result.count, afterCheckout, replayed: false }
        })
    }
}

// 找同一個 key 先前成功的送出（群內現貨下單也用，lib/shop/place-shop-order）；key 屬於別人、別的卡盒或內容不同時拒絕（前端換了內容一定會換 key，不同代表有問題）
export async function findSubmission(
    db: Prisma.TransactionClient | typeof prisma,
    key: string,
    expected: { userId: string; saleId: number; itemsKey: string }
): Promise<PlaceOrderResult | null> {
    const found = await db.orderSubmission.findUnique({
        where: { key },
        select: {
            itemsKey: true,
            phase: true,
            ticketNo: true,
            ticketCount: true,
            afterCheckout: true,
            order: { select: { userId: true, saleId: true } },
        },
    })
    if (!found) return null
    if (found.order.userId !== expected.userId || found.order.saleId !== expected.saleId || found.itemsKey !== expected.itemsKey) {
        throw new OrderConflict('這次送出的內容和先前不同，請重新整理後再送出')
    }
    return {
        phase: found.phase as BoxPhase,
        ticketNo: found.ticketNo,
        createdCount: found.ticketCount,
        afterCheckout: found.afterCheckout,
        replayed: true,
    }
}

export function isUniqueViolation(error: unknown) {
    return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002'
}
