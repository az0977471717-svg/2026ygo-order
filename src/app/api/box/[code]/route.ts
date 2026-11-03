import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { getCurrentUser } from '@/lib/current-user'

export async function GET(request: Request, { params }: { params: Promise<{ code: string }> }) {
    try {
        const { code } = await params

        const box = await prisma.box.findUnique({
            where: { code },
            include: {
                cards: {
                    include: { skus: { orderBy: { id: 'asc' } } },
                    orderBy: { cardNumber: 'asc' },
                },
            },
        })

        if (!box) {
            return NextResponse.json({ success: false, error: '找不到此盒' }, { status: 404 })
        }

        const user = await getCurrentUser()

        let tickets: any[] = []
        if (user) {
            const order = await prisma.order.findUnique({
                where: {
                    boxId_userId: {
                        boxId: box.id,
                        userId: user.id,
                    },
                },
                include: {
                    tickets: {
                        where: { status: 'ACTIVE' },
                        include: { sku: { include: { card: true } } },
                        orderBy: [{ ticketNo: 'asc' }, { id: 'asc' }],
                    },
                },
            })
            if (order) {
                tickets = order.tickets
            }
        }

        return NextResponse.json({ success: true, box, tickets })
    } catch (error: any) {
        return NextResponse.json({ success: false, error: error.message }, { status: 500 })
    }
}
