import 'server-only'

import { getCurrentShopId } from '@/lib/core/shop'
import { Prisma } from '@/generated/prisma/client'
import { prisma } from '@/lib/core/prisma'
import { getBoxPhase, isBoxOrderable, type BoxPhase } from '@/lib/box/box-status'
import { getLeftovers } from '@/lib/order/leftover'
import { lockBox } from '@/lib/core/box-lock'

// 下單共用（只在伺服器端使用）：群友自己下單（/api/order）與管理員代加剩卡（/api/admin/boxes/[code]/proxy-order）
// 兩邊規則完全相同：鎖玩家 → 鎖卡盒 → 確認階段與品項 → 剩卡檢查張數與定價 → 建立號碼牌
// - 預購 / 加購（截單後到配卡公布前）：號碼牌接續往後排，配卡時依號碼牌分配
// - 剩卡加購（配卡公布後）：只能買有剩的張數，買到即算配到
// 管理員代加只限剩卡加購（leftoverOnly）：公布配卡前代下單等於替人搶號碼牌，不開放
// 群內剩卡加購關閉（boxes.leftover_closed_at，例如剩卡轉上露天）時，群友不能自己買剩卡；管理員代加不受影響

export const MAX_QTY_PER_SKU = 99

export type OrderItem = { skuId: number; qty: number }

// 交易中的商業規則錯誤：訊息直接給使用者看
export class OrderConflict extends Error {
    constructor(
        message: string,
        public status: 400 | 403 | 404 | 409 = 409
    ) {
        super(message)
    }
}

// 品項格式驗證：回傳 { items } 或 { error }；張數 0 的略過
export function parseOrderItems(items: unknown): { items: OrderItem[] } | { error: string } {
    if (!Array.isArray(items)) return { error: '缺少必要參數或格式錯誤' }
    const result: OrderItem[] = []
    for (const item of items) {
        const skuId = Number(item?.skuId)
        const qty = Number(item?.qty)
        if (!Number.isInteger(skuId) || !Number.isInteger(qty) || qty < 0 || qty > MAX_QTY_PER_SKU) {
            return { error: `品項格式錯誤，每個品項張數需為 0 ~ ${MAX_QTY_PER_SKU} 的整數` }
        }
        if (qty > 0) result.push({ skuId, qty })
    }
    if (result.length === 0) return { error: '請至少選擇一張卡' }
    return { items: result }
}

export async function placeOrder(input: {
    userId: string // 下單的群友
    boxId: number
    items: OrderItem[]
    actorUserId: string // 操作的人：群友自己，或代加的管理員
    leftoverOnly?: boolean
    byAdmin?: boolean // 管理員代加（不看操作的人是不是本人：管理員也可能替自己代加）
}): Promise<{ phase: BoxPhase; ticketNo: number; createdCount: number; afterCheckout: boolean }> {
    const { userId, boxId, items, actorUserId, leftoverOnly, byAdmin = false } = input

    // 只能下目前這家店的卡盒
    const box = await prisma.box.findUnique({ where: { id: boxId, shopId: await getCurrentShopId() } })
    if (!box) throw new OrderConflict('找不到此卡盒', 404)
    if (!isBoxOrderable(box)) throw new OrderConflict('此卡盒目前不開放下單')
    const phase = getBoxPhase(box)
    if (leftoverOnly && phase !== 'LEFTOVER') throw new OrderConflict('公布配卡後才能代加剩卡')
    const isLeftover = phase === 'LEFTOVER'
    const skuIds = [...new Set(items.map((i) => i.skuId))]

    return prisma.$transaction(async (tx) => {
        // 先鎖住玩家（共享鎖，同一玩家可以同時下多盒）再鎖卡盒，順序與清除個資相同（先玩家、後卡盒），不會互相卡住
        // 確認送出期間沒有被停用或清除個資；身分看玩家在這個卡盒所屬店家的成員資料（同時鎖住使用者與成員兩列）
        const [player] = await tx.$queryRaw<{ status: string }[]>`
            SELECT m.status FROM users u
            JOIN shop_members m ON m.user_id = u.id AND m.shop_id = ${box.shopId}
            WHERE u.id = ${userId}
            FOR SHARE`
        if (!player) throw new OrderConflict('找不到此會員', 404)
        if (player.status !== 'APPROVED') {
            throw new OrderConflict(byAdmin ? '這位會員不是已核准的狀態，無法代加' : '帳號目前無法預購，請重新整理')
        }

        // 鎖住卡盒：與公布配卡、結帳、刪除卡片依序執行，並確認階段在送出期間沒有變（例如剛好重新公布配卡）
        const current = await lockBox(tx, box.id)
        if (!current || !isBoxOrderable(current) || getBoxPhase(current) !== phase) {
            throw new OrderConflict('卡盒狀態剛剛有變動，請重新整理後再送出')
        }

        // 所有品項必須屬於這個卡盒；鎖住卡盒後才檢查，避免檢查後品項剛好被刪除
        const validSkuCount = await tx.cardSku.count({
            where: { id: { in: skuIds }, card: { boxId: box.id } },
        })
        if (validSkuCount !== skuIds.length) {
            throw new OrderConflict('有品項已經不在這個卡盒（可能剛被移除），請重新整理後再選')
        }

        if (isLeftover && current.leftoverClosedAt && !byAdmin) {
            throw new OrderConflict('群內剩卡加購已停止，請重新整理')
        }
        if (isLeftover) {
            // 鎖住這些品項，多人同時搶剩卡時依序處理，避免超賣
            await tx.$queryRaw`SELECT id FROM card_skus WHERE id IN (${Prisma.join(skuIds)}) FOR UPDATE`
            // 定版後還沒定價的剩卡不能買：買了會結不了帳，要等管理員定價
            if (current.pricesLockedAt) {
                const unpriced = await tx.cardSku.count({ where: { id: { in: skuIds }, referencePrice: null } })
                if (unpriced > 0) throw new OrderConflict('有品項尚未定價，等管理員定價後才能購買，請重新整理')
            }
            const leftovers = await getLeftovers(tx, box.id, skuIds)
            for (const { skuId, qty } of items) {
                const left = leftovers.get(skuId) ?? 0
                if (qty > left) {
                    throw new OrderConflict(left > 0 ? `有品項剩卡只剩 ${left} 張，請重新整理後再選` : '有品項已經沒有剩卡了，請重新整理')
                }
            }
        }

        // upsert 避免同一玩家同時送出時撞到 (boxId, userId) 唯一鍵
        const order = await tx.order.upsert({
            where: { boxId_userId: { boxId: box.id, userId } },
            update: {},
            create: { boxId: box.id, userId },
        })

        // 這次送出取得一個新號碼牌（原子遞增，多人同時送出也不會拿到同一號）
        const { ticketSeq } = await tx.box.update({
            where: { id: box.id },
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
        if (isLeftover) {
            await tx.auditLog.create({
                data: {
                    shopId: await getCurrentShopId(),
                    boxId: box.id,
                    actorUserId,
                    targetUserId: userId,
                    actionType: 'LEFTOVER_PURCHASE',
                    afterVal: { ticketNo: ticketSeq, items, afterCheckout, byAdmin },
                },
            })
        }
        return { phase, ticketNo: ticketSeq, createdCount: result.count, afterCheckout }
    })
}
