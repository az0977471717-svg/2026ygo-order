import { NextResponse } from 'next/server'
import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { getCurrentUser } from '@/lib/current-user'
import { getBoxPhase, isBoxOrderable } from '@/lib/box-status'
import { getLeftovers } from '@/lib/leftover'
import { lockBox } from '@/lib/box-lock'

const MAX_QTY_PER_SKU = 99

// 交易中的商業規則錯誤（回 409，訊息直接給玩家看）
class OrderConflict extends Error {}

export async function POST(request: Request) {
    try {
        const body = await request.json()
        const { boxId, items } = body // items 格式: [{ skuId: number, qty: number }]

        // 1. 參數驗證
        const boxIdNum = Number(boxId)
        if (!Number.isInteger(boxIdNum) || !Array.isArray(items)) {
            return NextResponse.json({ success: false, error: '缺少必要參數或格式錯誤' }, { status: 400 })
        }

        const orderItems: { skuId: number; qty: number }[] = []
        for (const item of items) {
            const skuId = Number(item?.skuId)
            const qty = Number(item?.qty)
            if (!Number.isInteger(skuId) || !Number.isInteger(qty) || qty < 0 || qty > MAX_QTY_PER_SKU) {
                return NextResponse.json(
                    { success: false, error: `品項格式錯誤，每個品項張數需為 0 ~ ${MAX_QTY_PER_SKU} 的整數` },
                    { status: 400 }
                )
            }
            if (qty > 0) orderItems.push({ skuId, qty })
        }

        if (orderItems.length === 0) {
            return NextResponse.json({ success: false, error: '請至少選擇一張卡' }, { status: 400 })
        }

        // 2. 玩家身分由登入 cookie 決定，且必須是管理員核准過的群組成員
        const user = await getCurrentUser()
        if (!user) {
            return NextResponse.json({ success: false, error: '請先使用 LINE 登入' }, { status: 401 })
        }
        if (user.status !== 'APPROVED') {
            return NextResponse.json({ success: false, error: '帳號尚未通過管理員審核，無法預購' }, { status: 403 })
        }

        // 3. 卡盒必須在可下單期間
        //    - 預購 / 加購（截單後到配卡公布前）：號碼牌接續往後排，配卡時依號碼牌分配
        //    - 剩卡加購（配卡公布後）：只能買有剩的張數，買到即算配到
        const box = await prisma.box.findUnique({ where: { id: boxIdNum } })
        if (!box) {
            return NextResponse.json({ success: false, error: '找不到此卡盒' }, { status: 404 })
        }
        if (!isBoxOrderable(box)) {
            return NextResponse.json({ success: false, error: '此卡盒目前不開放下單' }, { status: 409 })
        }

        const skuIds = [...new Set(orderItems.map((i) => i.skuId))]
        const phase = getBoxPhase(box)
        const isLeftover = phase === 'LEFTOVER'

        // 4. 在同一個交易中建立訂單與號碼牌，任何一步失敗就全部回滾
        const { ticketNo, createdCount, afterCheckout } = await prisma.$transaction(async (tx) => {
            // 先鎖住玩家（共享鎖，同一玩家可以同時下多盒）再鎖卡盒，順序與清除個資相同（先玩家、後卡盒），不會互相卡住
            // 確認送出期間沒有被停用或清除個資
            const [player] = await tx.$queryRaw<{ status: string }[]>`SELECT status FROM users WHERE id = ${user.id} FOR SHARE`
            if (player?.status !== 'APPROVED') throw new OrderConflict('帳號目前無法預購，請重新整理')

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
            if (isLeftover) {
                // 鎖住這些品項，多人同時搶剩卡時依序處理，避免超賣
                await tx.$queryRaw`SELECT id FROM card_skus WHERE id IN (${Prisma.join(skuIds)}) FOR UPDATE`
                // 定版後還沒定價的剩卡不能買：買了會結不了帳，要等管理員定價
                if (current.pricesLockedAt) {
                    const unpriced = await tx.cardSku.count({ where: { id: { in: skuIds }, referencePrice: null } })
                    if (unpriced > 0) throw new OrderConflict('有品項尚未定價，等管理員定價後才能購買，請重新整理')
                }
                const leftovers = await getLeftovers(tx, box.id, skuIds)
                for (const { skuId, qty } of orderItems) {
                    const left = leftovers.get(skuId) ?? 0
                    if (qty > left) {
                        throw new OrderConflict(left > 0 ? `有品項剩卡只剩 ${left} 張，請重新整理後再選` : '有品項已經沒有剩卡了，請重新整理')
                    }
                }
            }

            // upsert 避免同一玩家同時送出時撞到 (boxId, userId) 唯一鍵
            const order = await tx.order.upsert({
                where: { boxId_userId: { boxId: box.id, userId: user.id } },
                update: {},
                create: { boxId: box.id, userId: user.id },
            })

            // 這次送出取得一個新號碼牌（原子遞增，多人同時送出也不會拿到同一號）
            const { ticketSeq } = await tx.box.update({
                where: { id: box.id },
                data: { ticketSeq: { increment: 1 } },
                select: { ticketSeq: true },
            })

            // 每一張卡一筆明細，同一次送出的卡共用同一個號碼牌
            // 剩卡加購的卡直接算配到
            const ticketsData = orderItems.flatMap(({ skuId, qty }) =>
                Array.from({ length: qty }, () => ({
                    orderId: order.id,
                    skuId,
                    ticketNo: ticketSeq,
                    status: 'ACTIVE',
                    isAllocated: isLeftover,
                }))
            )
            const result = await tx.orderCardTicket.createMany({ data: ticketsData })

            // 已結帳的玩家買剩卡：原本的結帳維持不變（已付的卡仍鎖定、不能退），
            // 新買的剩卡另外「補結帳」（/api/box/[code]/checkout），金額記成一筆補繳
            const afterCheckout = isLeftover && !!order.checkedOutAt
            if (isLeftover) {
                await tx.auditLog.create({
                    data: {
                        boxId: box.id,
                        actorUserId: user.id,
                        targetUserId: user.id,
                        actionType: 'LEFTOVER_PURCHASE',
                        afterVal: { ticketNo: ticketSeq, items: orderItems, afterCheckout },
                    },
                })
            }
            return { ticketNo: ticketSeq, createdCount: result.count, afterCheckout }
        })

        const kind = phase === 'OPEN' ? '預購' : isLeftover ? '剩卡加購' : '加購'
        return NextResponse.json({
            success: true,
            message:
                `${kind}提交成功！號碼牌 #${ticketNo}，共 ${createdCount} 張卡。` +
                (afterCheckout ? '\n先前已結帳，新買的剩卡請到「我的訂單」按「補結帳」。' : ''),
        })
    } catch (error: any) {
        if (error instanceof OrderConflict) {
            return NextResponse.json({ success: false, error: error.message }, { status: 409 })
        }
        return NextResponse.json({ success: false, error: error.message }, { status: 500 })
    }
}
