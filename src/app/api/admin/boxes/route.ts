import { getCurrentShopId, shopBoxWhere } from '@/lib/core/shop'
import { NextResponse } from 'next/server'
import { prisma } from '@/lib/core/prisma'
import { requireAdmin, requireStaff } from '@/lib/core/current-user'
import { isValidBoxCode, revalidateBox } from '@/lib/box/catalog'
import { serverErrorMessage } from '@/lib/core/api-error'
import { listAdminBoxes } from '@/lib/box/admin-boxes'
import { parseOfficialUrl } from '@/lib/box/official-url'

// 卡盒清單（卡盒功能頁頁首的切換卡盒，點開時才載入）
export async function GET() {
    try {
        const auth = await requireStaff()
        if ('error' in auth) return auth.error
        return NextResponse.json({ success: true, boxes: await listAdminBoxes(auth.user.shopId) })
    } catch (error: unknown) {
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}

// 新增卡盒  body: { code, name, releaseDate, openAt, closeAt, officialUrl? }（日期為含時區的 ISO 字串；officialUrl 選填，只接受官方網站）
// 建立後狀態為 DRAFT（準備中）：玩家看不到；匯入卡表後在卡盒設定頁按「公開給玩家」才變成 OPEN
export async function POST(request: Request) {
    try {
        const auth = await requireAdmin()
        if ('error' in auth) return auth.error

        const body = await request.json().catch(() => ({}))
        const code = typeof body?.code === 'string' ? body.code.trim() : ''
        const name = typeof body?.name === 'string' ? body.name.trim() : ''
        if (!isValidBoxCode(code)) {
            return NextResponse.json({ success: false, error: '卡盒代號限英數字、- 與 _，最多 32 字' }, { status: 400 })
        }
        if (!name || name.length > 100) {
            return NextResponse.json({ success: false, error: '請填寫卡盒名稱（限 100 字）' }, { status: 400 })
        }
        const releaseDate = new Date(body?.releaseDate)
        const openAt = new Date(body?.openAt)
        const closeAt = new Date(body?.closeAt)
        if ([releaseDate, openAt, closeAt].some((d) => Number.isNaN(d.getTime()))) {
            return NextResponse.json({ success: false, error: '日期格式錯誤' }, { status: 400 })
        }
        if (openAt >= closeAt) {
            return NextResponse.json({ success: false, error: '截止時間必須晚於開放時間' }, { status: 400 })
        }
        const official = parseOfficialUrl(body?.officialUrl)
        if (!official.ok) return NextResponse.json({ success: false, error: official.error }, { status: 400 })
        const officialUrl = official.url

        const exists = await prisma.box.findUnique({ where: await shopBoxWhere(code), select: { id: true } })
        if (exists) {
            return NextResponse.json({ success: false, error: `卡盒代號 ${code} 已經存在` }, { status: 409 })
        }

        // 卡盒（型錄）和它的販售一起建立（目前一盒一次販售）；販售品項在匯入卡表時建立（新卡盒還沒有品項）
        const shopId = await getCurrentShopId()
        const box = await prisma.$transaction(async (tx) => {
            const created = await tx.box.create({
                data: { shopId: auth.user.shopId, code, name, releaseDate, officialUrl },
                select: { id: true, code: true },
            })
            const sale = await tx.sale.create({
                data: { boxId: created.id, kind: 'PREORDER', status: 'DRAFT', openAt, closeAt },
                select: { id: true },
            })
            return { ...created, saleId: sale.id }
        })
        await prisma.auditLog.create({
            data: {
                shopId,
                boxId: box.id,
                saleId: box.saleId,
                actorUserId: auth.user.id,
                actionType: 'BOX_CREATE',
                afterVal: { code, name, releaseDate, openAt, closeAt, officialUrl },
            },
        })

        // 大廳列表要出現新卡盒；同代號先前若被查過（快取了「不存在」）也一併清除
        revalidateBox(code)
        return NextResponse.json({ success: true, box: { id: box.id, code: box.code } })
    } catch (error: any) {
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}
