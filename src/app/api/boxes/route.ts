import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'

export async function GET() {
    try {
        const boxes = await prisma.box.findMany({
            orderBy: { releaseDate: 'desc' },
        })
        return NextResponse.json({ success: true, boxes })
    } catch (error: any) {
        return NextResponse.json({ success: false, error: error.message }, { status: 500 })
    }
}