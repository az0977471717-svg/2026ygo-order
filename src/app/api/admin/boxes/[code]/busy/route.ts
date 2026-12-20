import { NextResponse } from 'next/server'
import { prisma } from '@/lib/core/prisma'
import { shopBoxWhere } from '@/lib/core/shop'
import { requireAdmin, requireStaff } from '@/lib/core/current-user'
import { serverErrorMessage } from '@/lib/core/api-error'
import { busyStatus, busyTokenOf, endBusy, renewBusy, startBusy } from '@/lib/box/box-busy'
import type { BusyTask } from '@/lib/box/box-busy-rules'

// 這盒進行中的長時間操作（lib/box/box-busy）：
// GET 現在有沒有人在做（型錄與卡表頁顯示）・POST 開始・PATCH 回報延長 / 進度・DELETE 結束
// 做的那台用 x-box-busy 標頭帶憑證

const TASKS: BusyTask[] = ['FILL_IMAGES', 'IMPORT']

async function boxIdOf(code: string) {
    const box = await prisma.box.findUnique({ where: await shopBoxWhere(code), select: { id: true } })
    return box?.id ?? null
}
const notFound = () => NextResponse.json({ success: false, error: '找不到此卡盒' }, { status: 404 })

export async function GET(request: Request, { params }: { params: Promise<{ code: string }> }) {
    try {
        const auth = await requireStaff()
        if ('error' in auth) return auth.error
        const boxId = await boxIdOf((await params).code)
        if (!boxId) return notFound()
        return NextResponse.json({ success: true, busy: await busyStatus(auth.user.shopId, boxId, request) })
    } catch (error) {
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}

export async function POST(request: Request, { params }: { params: Promise<{ code: string }> }) {
    try {
        const auth = await requireAdmin()
        if ('error' in auth) return auth.error
        const body = await request.json().catch(() => ({}))
        const task = body?.task as BusyTask
        if (!TASKS.includes(task)) return NextResponse.json({ success: false, error: '操作種類錯誤' }, { status: 400 })
        const boxId = await boxIdOf((await params).code)
        if (!boxId) return notFound()
        const r = await startBusy(auth.user.shopId, boxId, auth.user.id, task, request)
        if (!r) return notFound()
        if ('busy' in r) return NextResponse.json({ success: false, busy: r.busy, error: '這盒正在由其他裝置處理，等那邊做完再試' }, { status: 409 })
        return NextResponse.json({ success: true, token: r.token })
    } catch (error) {
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}

export async function PATCH(request: Request, { params }: { params: Promise<{ code: string }> }) {
    try {
        const auth = await requireAdmin()
        if ('error' in auth) return auth.error
        const token = busyTokenOf(request)
        if (!token) return NextResponse.json({ success: false, error: '缺少憑證' }, { status: 400 })
        const body = await request.json().catch(() => ({}))
        const progress = typeof body?.progress === 'string' ? body.progress.slice(0, 40) : null
        const boxId = await boxIdOf((await params).code)
        if (!boxId) return notFound()
        return NextResponse.json({ success: true, alive: await renewBusy(boxId, token, progress) })
    } catch (error) {
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}

export async function DELETE(request: Request, { params }: { params: Promise<{ code: string }> }) {
    try {
        const auth = await requireAdmin()
        if ('error' in auth) return auth.error
        const token = busyTokenOf(request)
        const boxId = await boxIdOf((await params).code)
        if (token && boxId) await endBusy(boxId, token)
        return NextResponse.json({ success: true })
    } catch (error) {
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}
