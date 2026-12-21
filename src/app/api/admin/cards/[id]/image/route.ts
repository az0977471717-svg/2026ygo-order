import { blockIfBusy } from '@/lib/box/box-busy'
import { NextResponse } from 'next/server'
import { prisma } from '@/lib/core/prisma'
import { requireAdmin } from '@/lib/core/current-user'
import { serverErrorMessage } from '@/lib/core/api-error'
import { revalidateBox } from '@/lib/box/catalog'
import { CARD_IMAGE_MAX_BYTES } from '@/lib/box/card-image'
import {
    R2NotConfigured,
    deleteImagesAfterResponse,
    headObject,
    isCardImageKey,
    keyFromPublicUrl,
    newCardImageKey,
    presignPut,
    publicUrlOf,
} from '@/lib/ruten/r2'

// 卡圖：群友卡盒頁卡名旁的縮圖（一張卡一張，同卡號的不同稀有度共用），存在 R2；卡片管理上傳
// 流程與露天照片相同（skus/[id]/ruten-image）：瀏覽器先縮圖轉 JPEG，再依序呼叫
// - POST：申請短效上傳網址  body: { size } → { uploadUrl, imageUrl, contentType }；瀏覽器用 PUT 把檔案傳到 uploadUrl
// - PUT：上傳完成後存入卡圖  body: { imageUrl, reference? }；只接受這張卡剛申請的網址，換圖時刪除舊檔（舊的是外部網址就只換掉）
//   卡圖剛被其他裝置換掉時回 409（不覆蓋，也不留下沒人用的檔案）
//   reference: 'yugipedia'：「補參考卡圖」用，只在卡圖還是空的時候存（已有卡圖回 { skipped: true }、剛上傳的刪掉），操作紀錄註明來源
// - DELETE：移除卡圖（R2 上的檔案一併刪除）
// 改完清除卡盒頁快取（卡表是預先渲染的）
// 只有管理員能用（卡片管理在卡盒設定頁）

const CONTENT_TYPE = 'image/jpeg'

// 只找得到這家店的卡
async function loadCard(idParam: string, shopId: string) {
    const id = Number(idParam)
    if (!Number.isInteger(id)) return null
    return prisma.card.findFirst({
        where: { id, box: { shopId } },
        select: { id: true, boxId: true, cardNumber: true, imageUrl: true, box: { select: { code: true } } },
    })
}

type Card = NonNullable<Awaited<ReturnType<typeof loadCard>>>

function errorResponse(error: unknown) {
    if (error instanceof R2NotConfigured) {
        return NextResponse.json({ success: false, error: error.message }, { status: 503 })
    }
    return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
}

const notFound = () => NextResponse.json({ success: false, error: '找不到此卡' }, { status: 404 })
const changedElsewhere = () =>
    NextResponse.json({ success: false, error: '這張卡的卡圖剛被其他裝置更新，請重新整理後再試' }, { status: 409 })

// 換圖或移除：只在卡圖還是讀到的那張時才改（兩台裝置同時換圖時，後到的會失敗）
// 成功後才清掉 R2 上的舊圖（回應送出後才刪；外部網址略過）
// 補參考卡圖（source = Yugipedia）一次補整盒：同一個人、同一盒、10 分鐘內的併進同一筆「補參考卡圖」紀錄（卡號加進 cardNumbers），
// 不會一張一筆塞滿操作紀錄；中途關掉網頁，已補的也記得到。手動上傳 / 移除照舊一張一筆
const REFERENCE_MERGE_MS = 10 * 60 * 1000

async function replaceImage(card: Card, next: string | null, actorUserId: string, shopId: string, source?: string) {
    const changed = await prisma.$transaction(async (tx) => {
        const r = await tx.card.updateMany({ where: { id: card.id, imageUrl: card.imageUrl }, data: { imageUrl: next } })
        if (r.count === 0) return false
        if (source === 'Yugipedia') {
            const now = new Date()
            const recent = await tx.auditLog.findFirst({
                where: {
                    shopId,
                    boxId: card.boxId,
                    actorUserId,
                    actionType: 'CARD_IMAGE_REFERENCE_FILL',
                    createdAt: { gte: new Date(now.getTime() - REFERENCE_MERGE_MS) },
                },
                orderBy: { id: 'desc' },
                select: { id: true, afterVal: true },
            })
            const prev = (recent?.afterVal ?? {}) as { cardNumbers?: unknown; firstAt?: unknown }
            const cardNumbers = Array.isArray(prev.cardNumbers) ? prev.cardNumbers.map(String) : []
            const afterVal = {
                source,
                cardNumbers: cardNumbers.includes(card.cardNumber) ? cardNumbers : [...cardNumbers, card.cardNumber],
                firstAt: typeof prev.firstAt === 'string' ? prev.firstAt : now.toISOString(),
                lastAt: now.toISOString(),
            }
            if (recent) await tx.auditLog.update({ where: { id: recent.id }, data: { afterVal } })
            else await tx.auditLog.create({ data: { shopId, boxId: card.boxId, actorUserId, actionType: 'CARD_IMAGE_REFERENCE_FILL', afterVal } })
            return true
        }
        await tx.auditLog.create({
            data: {
                shopId,
                boxId: card.boxId,
                actorUserId,
                actionType: 'CARD_IMAGE_UPDATE',
                beforeVal: { cardNumber: card.cardNumber, imageUrl: card.imageUrl },
                afterVal: { cardNumber: card.cardNumber, imageUrl: next, ...(source ? { source } : {}) },
            },
        })
        return true
    })
    if (changed) {
        deleteImagesAfterResponse([card.imageUrl], card.boxId)
        revalidateBox(card.box.code)
    }
    return changed
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
    try {
        const auth = await requireAdmin()
        if ('error' in auth) return auth.error

        const card = await loadCard((await params).id, auth.user.shopId)
        if (!card) return notFound()
        const blocked = await blockIfBusy(auth.user.shopId, card.boxId, request)
        if (blocked) return blocked

        const body = await request.json().catch(() => ({}))
        const size = Number(body?.size)
        if (!Number.isInteger(size) || size <= 0) {
            return NextResponse.json({ success: false, error: '缺少檔案大小' }, { status: 400 })
        }
        if (size > CARD_IMAGE_MAX_BYTES) {
            return NextResponse.json(
                { success: false, error: `圖片太大（上限 ${CARD_IMAGE_MAX_BYTES / 1024 / 1024}MB），請換一張` },
                { status: 400 }
            )
        }

        const key = newCardImageKey(card.boxId, card.id)
        return NextResponse.json({
            success: true,
            uploadUrl: await presignPut(key, CONTENT_TYPE, size),
            imageUrl: publicUrlOf(key),
            contentType: CONTENT_TYPE,
        })
    } catch (error) {
        return errorResponse(error)
    }
}

export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
    try {
        const auth = await requireAdmin()
        if ('error' in auth) return auth.error

        const card = await loadCard((await params).id, auth.user.shopId)
        if (!card) return notFound()
        const blocked = await blockIfBusy(auth.user.shopId, card.boxId, request)
        if (blocked) return blocked

        const body = await request.json().catch(() => ({}))
        const imageUrl = typeof body?.imageUrl === 'string' ? body.imageUrl : ''
        const key = keyFromPublicUrl(imageUrl)
        // 只接受這張卡的路徑（POST 產生的 boxes/{卡盒}/c{卡片}-...），不能存外部網址或別張卡的圖
        if (!key || !isCardImageKey(key, card.boxId, card.id)) {
            return NextResponse.json({ success: false, error: '卡圖網址不正確' }, { status: 400 })
        }
        const head = await headObject(key)
        if (!head) return NextResponse.json({ success: false, error: '卡圖還沒上傳完成，請重新上傳' }, { status: 409 })

        // 補參考卡圖：只補空的，期間有人上傳了就不蓋過去
        if (body?.reference === 'yugipedia') {
            if (card.imageUrl || !(await replaceImage(card, imageUrl, auth.user.id, auth.user.shopId, 'Yugipedia'))) {
                deleteImagesAfterResponse([imageUrl], card.boxId)
                return NextResponse.json({ success: true, skipped: true })
            }
            return NextResponse.json({ success: true, imageUrl })
        }

        if (imageUrl !== card.imageUrl && !(await replaceImage(card, imageUrl, auth.user.id, auth.user.shopId))) {
            // 沒存進去：剛上傳的這張沒人用，一併清掉
            deleteImagesAfterResponse([imageUrl], card.boxId)
            return changedElsewhere()
        }

        return NextResponse.json({ success: true, imageUrl })
    } catch (error) {
        return errorResponse(error)
    }
}

export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
    try {
        const auth = await requireAdmin()
        if ('error' in auth) return auth.error

        const card = await loadCard((await params).id, auth.user.shopId)
        if (!card) return notFound()
        const blocked = await blockIfBusy(auth.user.shopId, card.boxId, request)
        if (blocked) return blocked

        if (card.imageUrl && !(await replaceImage(card, null, auth.user.id, auth.user.shopId))) return changedElsewhere()

        return NextResponse.json({ success: true })
    } catch (error) {
        return errorResponse(error)
    }
}
