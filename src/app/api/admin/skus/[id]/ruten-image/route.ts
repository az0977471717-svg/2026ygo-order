import { NextResponse } from 'next/server'
import { prisma } from '@/lib/core/prisma'
import { requireStaff } from '@/lib/core/current-user'
import { serverErrorMessage } from '@/lib/core/api-error'
import { RUTEN_IMAGE_MAX_BYTES } from '@/lib/ruten/ruten'
import { revalidateBox } from '@/lib/box/catalog'
import {
    R2NotConfigured,
    deleteImagesAfterResponse,
    headObject,
    isSkuImageKey,
    keyFromPublicUrl,
    newSkuImageKey,
    presignPut,
    publicUrlOf,
} from '@/lib/ruten/r2'

// 露天主圖：每個品項（稀有度）一張實卡照片，存在 R2，導出露天時打包成 images.zip
// 瀏覽器先縮圖並轉成 JPEG（lib/ruten/image-compress），再依序呼叫：
// - POST：申請短效上傳網址  body: { size }（JPEG 檔案大小）→ { uploadUrl, imageUrl }；瀏覽器用 PUT 把檔案傳到 uploadUrl
// - PUT：上傳完成後存入照片  body: { imageUrl }；只接受這個品項剛申請的網址，換照片時刪除舊檔
//   照片剛被其他裝置換掉時回 409（不覆蓋，也不留下沒人用的檔案）
// - DELETE：移除照片（同時刪除 R2 上的檔案）
// 改完清除卡盒頁快取：卡片沒有卡圖時，群友卡盒頁改用實卡照（lib/box/card-image displayCardImage）

const CONTENT_TYPE = 'image/jpeg'

// 只找得到這家店的品項；照片存在販售品項上，同一個品項在這盒每一次販售都用同一張（實卡照跟著卡走），以最早的那一次為準
// 回傳的 id 是品項 id（網址上的 id），saleId 是販售 id
async function loadSku(idParam: string, shopId: string) {
    const id = Number(idParam)
    if (!Number.isInteger(id)) return null
    const items = await prisma.saleItem.findMany({
        where: { skuId: id, sale: { box: { shopId } } },
        orderBy: { saleId: 'asc' },
        select: {
            saleId: true,
            rutenImageUrl: true,
            sale: { select: { status: true } },
            sku: { select: { card: { select: { boxId: true, box: { select: { code: true } } } } } },
        },
    })
    const item = items[0]
    if (!item) return null
    const hasActiveSale = items.some((x) => x.sale.status !== 'ARCHIVED')
    return { id, saleId: item.saleId, rutenImageUrl: item.rutenImageUrl, card: item.sku.card, hasActiveSale }
}

function errorResponse(error: unknown) {
    if (error instanceof R2NotConfigured) {
        return NextResponse.json({ success: false, error: error.message }, { status: 503 })
    }
    return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
}

const notFound = () => NextResponse.json({ success: false, error: '找不到此品項' }, { status: 404 })
const saleEnded = () => NextResponse.json({ success: false, error: '這盒的販售已全部結束，無法更改實卡照' }, { status: 409 })

type Sku = NonNullable<Awaited<ReturnType<typeof loadSku>>>

// 換照片或移除照片：只在照片還是讀到的那張時才改（兩台裝置同時換照片時，後到的會失敗，不會留下沒人用的檔案）
// 成功回傳 true；改成功後才清掉 R2 上的舊照片（回應送出後才刪，失敗只記 log，以資料庫為準）
async function replaceImage(sku: Sku, next: string | null, actorUserId: string, shopId: string) {
    const changed = await prisma.$transaction(async (tx) => {
        const r = await tx.saleItem.updateMany({
            where: { saleId: sku.saleId, skuId: sku.id, rutenImageUrl: sku.rutenImageUrl },
            data: { rutenImageUrl: next },
        })
        if (r.count === 0) return false
        // 這個品項在其他販售（例：單卡預購之後的露天上架）也換成同一張
        await tx.saleItem.updateMany({ where: { skuId: sku.id, saleId: { not: sku.saleId } }, data: { rutenImageUrl: next } })
        await tx.auditLog.create({
            data: {
                shopId,
                boxId: sku.card.boxId,
                saleId: sku.saleId,
                skuId: sku.id,
                actorUserId,
                actionType: 'RUTEN_IMAGE_UPDATE',
                beforeVal: { rutenImageUrl: sku.rutenImageUrl },
                afterVal: { rutenImageUrl: next },
            },
        })
        return true
    })
    if (changed) {
        deleteImagesAfterResponse([sku.rutenImageUrl], sku.card.boxId)
        revalidateBox(sku.card.box.code)
    }
    return changed
}

const changedElsewhere = () =>
    NextResponse.json({ success: false, error: '這個品項的照片剛被其他裝置更新，請重新整理後再試' }, { status: 409 })

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
    try {
        const auth = await requireStaff()
        if ('error' in auth) return auth.error

        const sku = await loadSku((await params).id, auth.user.shopId)
        if (!sku) return notFound()
        if (!sku.hasActiveSale) return saleEnded()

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
        const auth = await requireStaff()
        if ('error' in auth) return auth.error

        const sku = await loadSku((await params).id, auth.user.shopId)
        if (!sku) return notFound()
        if (!sku.hasActiveSale) return saleEnded()

        const body = await request.json().catch(() => ({}))
        const imageUrl = typeof body?.imageUrl === 'string' ? body.imageUrl : ''
        const key = keyFromPublicUrl(imageUrl)
        // 只接受這個品項的路徑（POST 產生的 boxes/{卡盒}/s{品項}-...），不能存外部網址或別的品項的照片
        if (!key || !isSkuImageKey(key, sku.card.boxId, sku.id)) {
            return NextResponse.json({ success: false, error: '照片網址不正確' }, { status: 400 })
        }
        const head = await headObject(key)
        if (!head) return NextResponse.json({ success: false, error: '照片還沒上傳完成，請重新上傳' }, { status: 409 })

        if (imageUrl !== sku.rutenImageUrl && !(await replaceImage(sku, imageUrl, auth.user.id, auth.user.shopId))) {
            // 沒存進去：剛上傳的這張沒人用，一併清掉
            deleteImagesAfterResponse([imageUrl], sku.card.boxId)
            return changedElsewhere()
        }

        return NextResponse.json({ success: true, imageUrl })
    } catch (error) {
        return errorResponse(error)
    }
}

export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
    try {
        const auth = await requireStaff()
        if ('error' in auth) return auth.error

        const sku = await loadSku((await params).id, auth.user.shopId)
        if (!sku) return notFound()
        if (!sku.hasActiveSale) return saleEnded()

        if (sku.rutenImageUrl && !(await replaceImage(sku, null, auth.user.id, auth.user.shopId))) return changedElsewhere()

        return NextResponse.json({ success: true })
    } catch (error) {
        return errorResponse(error)
    }
}
