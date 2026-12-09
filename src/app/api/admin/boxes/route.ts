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

// 新增卡盒（只建型錄）  body: { code, name, releaseDate, officialUrl? }（日期為含時區的 ISO 字串；officialUrl 選填，只接受官方網站）
// 選卡盒精靈的第一步：建好型錄、匯入卡表後，再用 POST /api/admin/boxes/[code]/sales 建立這次的販售（開團或直接上露天）
// 還沒有販售的卡盒群友看不到，後台列為準備中，點進去會回到精靈繼續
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
        if (Number.isNaN(releaseDate.getTime())) {
            return NextResponse.json({ success: false, error: '發售日格式錯誤' }, { status: 400 })
        }
        const official = parseOfficialUrl(body?.officialUrl)
        if (!official.ok) return NextResponse.json({ success: false, error: official.error }, { status: 400 })
        const officialUrl = official.url

        const exists = await prisma.box.findUnique({ where: await shopBoxWhere(code), select: { id: true } })
        if (exists) {
            return NextResponse.json({ success: false, error: `卡盒代號 ${code} 已經存在` }, { status: 409 })
        }

        const box = await prisma.box.create({
            data: { shopId: auth.user.shopId, code, name, releaseDate, officialUrl },
            select: { id: true, code: true },
        })
        await prisma.auditLog.create({
            data: {
                shopId: await getCurrentShopId(),
                boxId: box.id,
                actorUserId: auth.user.id,
                actionType: 'BOX_CREATE',
                afterVal: { code, name, releaseDate, officialUrl },
            },
        })

        // 同代號先前若被查過（快取了「不存在」）一併清除
        revalidateBox(code)
        return NextResponse.json({ success: true, box })
    } catch (error: unknown) {
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}
