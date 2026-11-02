import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireAdmin } from '@/lib/current-user'

// 修改卡盒的預購開放 / 截止時間
export async function PATCH(request: Request, { params }: { params: Promise<{ code: string }> }) {
    try {
        const auth = await requireAdmin()
        if ('error' in auth) return auth.error

        const { code } = await params
        const body = await request.json()

        // 前端傳 ISO 字串（含時區），避免伺服器與瀏覽器時區不同造成時間偏移
        const openAt = new Date(body?.openAt)
        const closeAt = new Date(body?.closeAt)
        if (Number.isNaN(openAt.getTime()) || Number.isNaN(closeAt.getTime())) {
            return NextResponse.json({ success: false, error: '開放時間或截止時間格式錯誤' }, { status: 400 })
        }
        if (openAt >= closeAt) {
            return NextResponse.json({ success: false, error: '截止時間必須晚於開放時間' }, { status: 400 })
        }

        const box = await prisma.box.findUnique({ where: { code } })
        if (!box) {
            return NextResponse.json({ success: false, error: '找不到此卡盒' }, { status: 404 })
        }

        const updated = await prisma.box.update({
            where: { code },
            data: { openAt, closeAt },
        })

        return NextResponse.json({ success: true, box: updated })
    } catch (error: any) {
        return NextResponse.json({ success: false, error: error.message }, { status: 500 })
    }
}
