import { NextResponse } from 'next/server'
import { prisma } from '@/lib/core/prisma'
import { requireAdmin } from '@/lib/core/current-user'
import { serverErrorMessage } from '@/lib/core/api-error'
import { revalidateBox } from '@/lib/box/catalog'
import { CARD_IMAGE_MAX_BYTES } from '@/lib/box/card-image'
import { fetchYugipediaImage, findYugipediaBoxCover, YugipediaBlocked } from '@/lib/box/yugipedia-fetch'
import { UserFacingError } from '@/lib/core/user-facing-error'
import {
    R2NotConfigured,
    deleteImagesAfterResponse,
    headObject,
    isBoxCoverKey,
    keyFromPublicUrl,
    newBoxCoverKey,
    presignPut,
    publicUrlOf,
} from '@/lib/ruten/r2'

// 卡盒封面圖（大廳卡片右側縮圖，一盒一張，選填）：存在 R2，只有管理員能改
// - GET ?yugipedia=1：依盒號從 Yugipedia 抓官方卡包／盒圖並直接回傳圖片（給瀏覽器縮圖壓 JPEG 再上傳 R2）
// - POST：申請短效 R2 上傳網址  body: { size } → { uploadUrl, imageUrl, contentType }
// - PUT：上傳完成後寫入 boxes.cover_image_url，清掉舊 R2 檔並立即更新大廳快取  body: { imageUrl, source? }
// - DELETE：移除封面圖並刪除 R2 檔案

const CONTENT_TYPE = 'image/jpeg'
type Params = { params: Promise<{ code: string }> }

async function loadBox(code: string, shopId: string) {
    return prisma.box.findUnique({
        where: { shopId_code: { shopId, code } },
        select: { id: true, code: true, mode: true, coverImageUrl: true },
    })
}

type BoxRow = NonNullable<Awaited<ReturnType<typeof loadBox>>>

const notFound = () => NextResponse.json({ success: false, error: '找不到此卡盒' }, { status: 404 })
const changedElsewhere = () =>
    NextResponse.json({ success: false, error: '這盒的封面圖剛被其他裝置更新，請重新整理後再試' }, { status: 409 })

function errorResponse(error: unknown) {
    if (error instanceof R2NotConfigured) return NextResponse.json({ success: false, error: error.message }, { status: 503 })
    if (error instanceof YugipediaBlocked) return NextResponse.json({ success: false, error: error.message }, { status: 503 })
    if (error instanceof UserFacingError) return NextResponse.json({ success: false, error: error.message }, { status: 400 })
    return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
}

async function replaceCover(box: BoxRow, next: string | null, actorUserId: string, shopId: string, source?: string) {
    const changed = await prisma.$transaction(async (tx) => {
        const r = await tx.box.updateMany({ where: { id: box.id, coverImageUrl: box.coverImageUrl }, data: { coverImageUrl: next } })
        if (r.count === 0) return false
        await tx.auditLog.create({
            data: {
                shopId,
                boxId: box.id,
                actorUserId,
                actionType: 'BOX_COVER_UPDATE',
                beforeVal: { coverImageUrl: box.coverImageUrl },
                afterVal: { coverImageUrl: next, ...(source ? { source } : {}) },
            },
        })
        return true
    })
    if (changed) {
        deleteImagesAfterResponse([box.coverImageUrl], box.id)
        revalidateBox(box.code, true)
    }
    return changed
}

export async function GET(request: Request, { params }: Params) {
    try {
        const auth = await requireAdmin()
        if ('error' in auth) return auth.error
        const box = await loadBox((await params).code, auth.user.shopId)
        if (!box) return notFound()
        const url = new URL(request.url)
        if (url.searchParams.get('yugipedia') !== '1') {
            return NextResponse.json({ success: true, coverImageUrl: box.coverImageUrl })
        }
        if (box.mode !== 'CATALOG') {
            return NextResponse.json({ success: false, error: '周邊型錄無法從 Yugipedia 找圖，請手動上傳' }, { status: 400 })
        }
        const found = await findYugipediaBoxCover(box.code)
        if (!found) {
            return NextResponse.json({ success: false, error: `Yugipedia 找不到 ${box.code} 的官方封面圖，請手動上傳` }, { status: 404 })
        }
        const img = await fetchYugipediaImage(found.url)
        return new NextResponse(img.body, {
            headers: {
                'Content-Type': img.contentType,
                'X-Cover-Name': encodeURIComponent(found.name),
                'Cache-Control': 'no-store',
            },
        })
    } catch (error) {
        return errorResponse(error)
    }
}

export async function POST(request: Request, { params }: Params) {
    try {
        const auth = await requireAdmin()
        if ('error' in auth) return auth.error
        const box = await loadBox((await params).code, auth.user.shopId)
        if (!box) return notFound()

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
        const key = newBoxCoverKey(box.id)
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

export async function PUT(request: Request, { params }: Params) {
    try {
        const auth = await requireAdmin()
        if ('error' in auth) return auth.error
        const box = await loadBox((await params).code, auth.user.shopId)
        if (!box) return notFound()

        const body = await request.json().catch(() => ({}))
        const imageUrl = typeof body?.imageUrl === 'string' ? body.imageUrl : ''
        const source = body?.source === 'Yugipedia' ? 'Yugipedia' : undefined
        const key = keyFromPublicUrl(imageUrl)
        if (!key || !isBoxCoverKey(key, box.id)) {
            return NextResponse.json({ success: false, error: '封面圖網址不正確' }, { status: 400 })
        }
        const head = await headObject(key)
        if (!head) return NextResponse.json({ success: false, error: '封面圖還沒上傳完成，請重新上傳' }, { status: 409 })

        if (imageUrl !== box.coverImageUrl && !(await replaceCover(box, imageUrl, auth.user.id, auth.user.shopId, source))) {
            deleteImagesAfterResponse([imageUrl], box.id)
            return changedElsewhere()
        }
        return NextResponse.json({ success: true, coverImageUrl: imageUrl })
    } catch (error) {
        return errorResponse(error)
    }
}

export async function DELETE(_request: Request, { params }: Params) {
    try {
        const auth = await requireAdmin()
        if ('error' in auth) return auth.error
        const box = await loadBox((await params).code, auth.user.shopId)
        if (!box) return notFound()

        if (box.coverImageUrl && !(await replaceCover(box, null, auth.user.id, auth.user.shopId))) return changedElsewhere()
        return NextResponse.json({ success: true })
    } catch (error) {
        return errorResponse(error)
    }
}
