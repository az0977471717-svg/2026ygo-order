import { getCurrentShopId, shopBoxWhere } from '@/lib/core/shop'
import { NextResponse } from 'next/server'
import { prisma } from '@/lib/core/prisma'
import { requireAdmin, requireStaff } from '@/lib/core/current-user'
import { isValidBoxCode, revalidateBox } from '@/lib/box/catalog'
import { serverErrorMessage } from '@/lib/core/api-error'
import { listAdminBoxes } from '@/lib/box/admin-boxes'
import { parseOfficialUrl } from '@/lib/box/official-url'
import { DEFAULT_BOX_MODE, isBoxMode, isItemMode, isKnownCategory, isValidModeCategory } from '@/lib/box/category'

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

// 新增卡盒 / 周邊商品冊（只建主檔）  body: { code, name, mode?, category?, releaseDate?, officialUrl? }
// - mode = CATALOG（預設）：卡盒型錄，releaseDate 必填，officialUrl 選填
// - mode = ITEM：周邊商品（第一層卡套、卡盒、備牌盒等），不需發售日與官方商品頁，只上架露天
export async function POST(request: Request) {
    try {
        const auth = await requireAdmin()
        if ('error' in auth) return auth.error

        const body = await request.json().catch(() => ({}))
        const modeRaw = body?.mode === undefined ? DEFAULT_BOX_MODE : body.mode
        if (!isBoxMode(modeRaw)) {
            return NextResponse.json({ success: false, error: '項目類型錯誤' }, { status: 400 })
        }
        const mode = modeRaw
        const itemMode = isItemMode(mode)
        const categoryRaw = body?.category === undefined ? (itemMode ? 'ACCESSORY' : 'YGO') : body.category
        if (!isKnownCategory(categoryRaw)) {
            return NextResponse.json({ success: false, error: '分類錯誤' }, { status: 400 })
        }
        if (!isValidModeCategory(mode, categoryRaw)) {
            return NextResponse.json({ success: false, error: '類型與分類配對不合法' }, { status: 400 })
        }
        const category = categoryRaw

        const code = typeof body?.code === 'string' ? body.code.trim() : ''
        const name = typeof body?.name === 'string' ? body.name.trim() : ''
        if (!isValidBoxCode(code)) {
            return NextResponse.json({ success: false, error: `${itemMode ? '代號' : '卡盒代號'}限英數字、- 與 _，最多 32 字` }, { status: 400 })
        }
        if (!name || name.length > 100) {
            return NextResponse.json({ success: false, error: `請填寫${itemMode ? '名稱' : '卡盒名稱'}（限 100 字）` }, { status: 400 })
        }
        // 周邊沒有發售日：沒填就用建立當下時間，畫面與清單不顯示
        const releaseDate = itemMode && !body?.releaseDate ? new Date() : new Date(body?.releaseDate)
        if (Number.isNaN(releaseDate.getTime())) {
            return NextResponse.json({ success: false, error: '發售日格式錯誤' }, { status: 400 })
        }
        let officialUrl: string | null = null
        if (!itemMode) {
            const official = parseOfficialUrl(body?.officialUrl)
            if (!official.ok) return NextResponse.json({ success: false, error: official.error }, { status: 400 })
            officialUrl = official.url
        }

        const exists = await prisma.box.findUnique({ where: await shopBoxWhere(code), select: { id: true } })
        if (exists) {
            return NextResponse.json({ success: false, error: `代號 ${code} 已經存在` }, { status: 409 })
        }

        const box = await prisma.box.create({
            data: { shopId: auth.user.shopId, code, name, mode, category, releaseDate, officialUrl },
            select: { id: true, code: true, mode: true, category: true },
        })
        await prisma.auditLog.create({
            data: {
                shopId: await getCurrentShopId(),
                boxId: box.id,
                actorUserId: auth.user.id,
                actionType: 'BOX_CREATE',
                afterVal: { code, name, mode, category, releaseDate, officialUrl },
            },
        })

        // 同代號先前若被查過（快取了「不存在」）一併清除
        revalidateBox(code)
        return NextResponse.json({ success: true, box })
    } catch (error: unknown) {
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}
