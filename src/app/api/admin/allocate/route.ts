import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'

// 取得該盒所有 SKU 的預購彙總與號碼牌清單
export async function GET(request: Request) {
    try {
        const { searchParams } = new URL(request.url)
        const boxId = searchParams.get('boxId') || '1307'

        const box = await prisma.box.findUnique({
            where: { code: boxId },
            include: {
                cards: {
                    include: {
                        skus: {
                            include: {
                                tickets: {
                                    where: { status: 'ACTIVE' },
                                    include: {
                                        order: {
                                            include: { user: true },
                                        },
                                    },
                                    orderBy: { id: 'asc' }, // 依號碼牌順序排序
                                },
                            },
                        },
                    },
                },
            },
        })

        return NextResponse.json({ success: true, box })
    } catch (error: any) {
        return NextResponse.json({ success: false, error: error.message }, { status: 500 })
    }
}