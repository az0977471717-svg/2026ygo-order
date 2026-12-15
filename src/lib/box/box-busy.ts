import 'server-only'
import { randomUUID } from 'node:crypto'
import { NextResponse } from 'next/server'
import { prisma } from '@/lib/core/prisma'
import { BUSY_HEADER, LEASE_MS, busyActive, busyMessage, deviceLabel, type BusyInfo, type BusyTask } from './box-busy-rules'

// 進行中的長時間操作（規則見 box-busy-rules）：開始、回報延長、結束，以及其他 API 的檢查

const busySelect = {
    busyTask: true,
    busyToken: true,
    busyUserId: true,
    busyDevice: true,
    busyProgress: true,
    busyStartedAt: true,
    busyUntil: true,
} as const

type BusyRow = { [K in keyof typeof busySelect]: K extends 'busyStartedAt' | 'busyUntil' ? Date | null : string | null }

async function infoOf(shopId: string, row: BusyRow, token: string | null): Promise<BusyInfo | null> {
    if (!row.busyTask || !row.busyStartedAt || !busyActive(row.busyUntil)) return null
    const member = row.busyUserId
        ? await prisma.shopMember.findUnique({
              where: { shopId_userId: { shopId, userId: row.busyUserId } },
              select: { groupNickname: true, user: { select: { lineDisplayName: true } } },
          })
        : null
    return {
        task: row.busyTask,
        userName: member?.groupNickname || member?.user.lineDisplayName || null,
        device: row.busyDevice,
        progress: row.busyProgress,
        startedAt: row.busyStartedAt.toISOString(),
        until: row.busyUntil!.toISOString(),
        mine: !!token && token === row.busyToken,
    }
}

export const busyTokenOf = (request: Request) => request.headers.get(BUSY_HEADER)

// 這盒現在有沒有人在做（給畫面顯示）
export async function busyStatus(shopId: string, boxId: number, request: Request): Promise<BusyInfo | null> {
    const row = await prisma.box.findUnique({ where: { id: boxId }, select: busySelect })
    return row ? infoOf(shopId, row, busyTokenOf(request)) : null
}

// 開始：沒人在做（或上一個過期了）才拿得到；拿不到回傳正在做的人；卡盒若已不存在回傳 null
export async function startBusy(
    shopId: string,
    boxId: number,
    userId: string,
    task: BusyTask,
    request: Request,
    attempt = 0
): Promise<{ token: string } | { busy: BusyInfo } | null> {
    const now = new Date()
    const token = randomUUID()
    const r = await prisma.box.updateMany({
        where: { id: boxId, OR: [{ busyUntil: null }, { busyUntil: { lte: now } }] },
        data: {
            busyTask: task,
            busyToken: token,
            busyUserId: userId,
            busyDevice: deviceLabel(request.headers.get('user-agent')),
            busyProgress: null,
            busyStartedAt: now,
            busyUntil: new Date(now.getTime() + LEASE_MS),
        },
    })
    if (r.count > 0) return { token }
    const row = await prisma.box.findUnique({ where: { id: boxId }, select: busySelect })
    if (!row) return null
    const busy = await infoOf(shopId, row, busyTokenOf(request))
    if (busy) return { busy }
    // 剛好在這一刻過期：最多重試一次，避免併發下無限遞迴
    if (attempt >= 1) return null
    return startBusy(shopId, boxId, userId, task, request, attempt + 1)
}

// 回報延長（順便更新進度）；false = 已經不是這台的了（休眠超過 1 分鐘被別台接手，或已結束）
export async function renewBusy(boxId: number, token: string, progress: string | null): Promise<boolean> {
    const now = new Date()
    const r = await prisma.box.updateMany({
        where: { id: boxId, busyToken: token, busyUntil: { gt: now } },
        data: { busyUntil: new Date(now.getTime() + LEASE_MS), ...(progress !== null ? { busyProgress: progress } : {}) },
    })
    return r.count > 0
}

export async function endBusy(boxId: number, token: string) {
    await prisma.box.updateMany({
        where: { id: boxId, busyToken: token },
        data: { busyTask: null, busyToken: null, busyUserId: null, busyDevice: null, busyProgress: null, busyStartedAt: null, busyUntil: null },
    })
}

// 會改這盒型錄 / 卡片的 API 先呼叫：別台正在做就回 409（做的那台自己帶憑證放行）；沒事回 null
export async function blockIfBusy(shopId: string, boxId: number, request: Request): Promise<NextResponse | null> {
    const busy = await busyStatus(shopId, boxId, request)
    if (!busy || busy.mine) return null
    return NextResponse.json({ success: false, error: busyMessage(busy), busy }, { status: 409 })
}
