import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireAdmin } from '@/lib/current-user'
import { serverErrorMessage } from '@/lib/api-error'
import { RUTEN_IMAGE_MAX_BYTES } from '@/lib/ruten'
import {
    R2NotConfigured,
    deleteObject,
    headObject,
    isSkuImageKey,
    keyFromPublicUrl,
    newSkuImageKey,
    presignPut,
    publicUrlOf,
} from '@/lib/r2'

// 露天主圖：每個品項（稀有度）一張實卡照片，存在 R2，導出露天時打包成 images.zip
// 瀏覽器先縮圖並轉成 JPEG（lib/image-compress），再依序呼叫：
// - POST：申請短效上傳網址  body: { size }（JPEG 檔案大小）→ { uploadUrl, imageUrl }；瀏覽器用 PUT 把檔案傳到 uploadUrl
// - PUT：上傳完成後存入照片  body: { imageUrl }；只接受這個品項剛申請的網址，換照片時刪除舊檔
// - DELETE：移除照片（同時刪除 R2 上的檔案）

const CONTENT_TYPE = 'image/jpeg'

// 只找得到這家店的品項
async function loadSku(idParam: string, shopId: string) {
    const id = Number(idParam)
    if (!Number.isInteger(id)) return null
    return prisma.cardSku.findFirst({
        where: { id, card: { box: { shopId } } },
        select: { id: true, rutenImageUrl: true, card: { select: { boxId: true } } },
    })
}

function errorResponse(error: unknown) {
    if (error instanceof R2NotConfigured) {
        return NextResponse.json({ success: false, error: error.message }, { status: 503 })
    }
    return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
}

const notFound = () => NextResponse.json({ success: false, error: '找不到此品項' }, { status: 404 })

// 舊照片是本 bucket 的檔案才刪；刪除失敗只留下沒用到的檔案，不影響結果
async function removeOldImage(url: string | null) {
    const key = url ? keyFromPublicUrl(url) : null
    if (!key) return
    await deleteObject(key).catch((e) => console.error('刪除舊的露天照片失敗', key, e))
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
    try {
        const auth = await requireAdmin()
        if ('error' in auth) return auth.error

        const sku = await loadSku((await params).id, auth.user.shopId)
        if (!sku) return notFound()

        const body = await request.json().catch(() => ({}))
        const size = Number(body?.size)
        if (!Number.isInteger(size) || size <= 0) {
            return NextResponse.json({ success: false, error: '缺少檔案大小' }, { status: 400 })
        }
        if (size > RUTEN_IMAGE_MAX_BYTES) {
            return NextResponse.json(
                { success: false, error: `照片太大（上限 ${RUTEN_IMAGE_MAX_BYTES / 1024 / 1024}MB），請重新選擇` },
                { status: 400 }
            )
        }

        const key = newSkuImageKey(sku.card.boxId, sku.id)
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

        const sku = await loadSku((await params).id, auth.user.shopId)
        if (!sku) return notFound()

        const body = await request.json().catch(() => ({}))
        const imageUrl = typeof body?.imageUrl === 'string' ? body.imageUrl : ''
        const key = keyFromPublicUrl(imageUrl)
        // 只接受這個品項的路徑（POST 產生的 boxes/{卡盒}/s{品項}-...），不能存外部網址或別的品項的照片
        if (!key || !isSkuImageKey(key, sku.card.boxId, sku.id)) {
            return NextResponse.json({ success: false, error: '照片網址不正確' }, { status: 400 })
        }
        const head = await headObject(key)
        if (!head) return NextResponse.json({ success: false, error: '照片還沒上傳完成，請重新上傳' }, { status: 409 })

        if (imageUrl !== sku.rutenImageUrl) {
            await prisma.$transaction([
                prisma.cardSku.update({ where: { id: sku.id }, data: { rutenImageUrl: imageUrl } }),
                prisma.auditLog.create({
                    data: {
                        shopId: auth.user.shopId,
                        boxId: sku.card.boxId,
                        skuId: sku.id,
                        actorUserId: auth.user.id,
                        actionType: 'RUTEN_IMAGE_UPDATE',
                        beforeVal: { rutenImageUrl: sku.rutenImageUrl },
                        afterVal: { rutenImageUrl: imageUrl },
                    },
                }),
            ])
            await removeOldImage(sku.rutenImageUrl)
        }

        return NextResponse.json({ success: true, imageUrl })
    } catch (error) {
        return errorResponse(error)
    }
}

export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
    try {
        const auth = await requireAdmin()
        if ('error' in auth) return auth.error

        const sku = await loadSku((await params).id, auth.user.shopId)
        if (!sku) return notFound()

        if (sku.rutenImageUrl) {
            await prisma.$transaction([
                prisma.cardSku.update({ where: { id: sku.id }, data: { rutenImageUrl: null } }),
                prisma.auditLog.create({
                    data: {
                        shopId: auth.user.shopId,
                        boxId: sku.card.boxId,
                        skuId: sku.id,
                        actorUserId: auth.user.id,
                        actionType: 'RUTEN_IMAGE_UPDATE',
                        beforeVal: { rutenImageUrl: sku.rutenImageUrl },
                        afterVal: { rutenImageUrl: null },
                    },
                }),
            ])
            await removeOldImage(sku.rutenImageUrl)
        }

        return NextResponse.json({ success: true })
    } catch (error) {
        return errorResponse(error)
    }
}
