import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireAdmin } from '@/lib/current-user'

// 取得該盒所有 SKU 的預購彙總與號碼牌清單
export async function GET(request: Request) {
    try {
        const auth = await requireAdmin()
        if ('error' in auth) return auth.error

        const { searchParams } = new URL(request.url)
        const code = searchParams.get('code')

        if (!code) {
            return NextResponse.json({ success: false, error: '缺少卡盒代號 code' }, { status: 400 })
        }

        const box = await prisma.box.findUnique({
            where: { code },
            include: {
                cards: {
                    orderBy: { cardNumber: 'asc' },
                    include: {
                        skus: {
                            orderBy: { id: 'asc' },
                            include: {
                                tickets: {
                                    where: { status: 'ACTIVE' },
                                    include: {
                                        order: {
                                            include: { user: true },
                                        },
                                    },
                                    orderBy: [{ ticketNo: 'asc' }, { id: 'asc' }], // 依號碼牌順序排序
                                },
                            },
                        },
                    },
                },
            },
        })

        if (!box) {
            return NextResponse.json({ success: false, error: '找不到此卡盒' }, { status: 404 })
        }

        return NextResponse.json({ success: true, box })
    } catch (error: any) {
        return NextResponse.json({ success: false, error: error.message }, { status: 500 })
    }
}
