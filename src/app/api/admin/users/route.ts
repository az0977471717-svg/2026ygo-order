import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireAdmin } from '@/lib/current-user'

// 會員清單：待審核的排最前面
export async function GET() {
    try {
        const auth = await requireAdmin()
        if ('error' in auth) return auth.error

        const users = await prisma.user.findMany({ orderBy: { createdAt: 'desc' } })
        const order: Record<string, number> = { PENDING: 0, APPROVED: 1, DISABLED: 2 }
        users.sort((a, b) => (order[a.status] ?? 9) - (order[b.status] ?? 9))

        return NextResponse.json({ success: true, users })
    } catch (error: any) {
        return NextResponse.json({ success: false, error: error.message }, { status: 500 })
    }
}
