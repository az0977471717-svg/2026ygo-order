import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireAdmin } from '@/lib/current-user'
import { MAX_PICK_GROUPS, endOfTaipeiDay, loadPickMembers, newPickToken, splitIntoGroups } from '@/lib/pick-list'

// 分卡分組連結（公布配卡後）
// - GET：目前有效的連結（每組的編號範圍、人數、張數）；stale = 產生後配卡有變動（有配到卡的群友和分組時不同），請重新產生
// - POST { groups }：重新產生，舊連結全部失效；依編號切成 groups 組連續範圍，張數盡量平均
// - DELETE：停用這盒全部連結
// 連結本身免登入、唯讀（/pick/[token]），當天 23:59（台灣時間）失效

async function findBox(code: string) {
    return prisma.box.findUnique({ where: { code }, select: { id: true, code: true, allocatedAt: true } })
}

async function activeLinks(boxId: number) {
    const links = await prisma.pickLink.findMany({
        where: { boxId, expiresAt: { gt: new Date() } },
        orderBy: { groupNo: 'asc' },
    })
    const members = await loadPickMembers(boxId)
    const byId = new Map(members.map((m) => [m.id, m]))
    // 分組時的群友和現在有配到卡的群友不同（例如重新公布配卡、退卡遞補）→ 提醒重新產生
    const linked = new Set(links.flatMap((l) => l.memberIds))
    const stale =
        links.length > 0 &&
        (members.some((m) => !linked.has(m.id)) || [...linked].some((id) => !byId.has(id)) ||
            links.some((l) => l.memberIds.some((id, i) => byId.get(id)?.no !== l.firstNo + i)))
    return {
        stale,
        expiresAt: links[0]?.expiresAt ?? null,
        links: links.map((l) => ({
            groupNo: l.groupNo,
            groupCount: l.groupCount,
            token: l.token,
            firstNo: l.firstNo,
            lastNo: l.firstNo + l.memberIds.length - 1,
            memberCount: l.memberIds.length,
            qty: l.memberIds.reduce((sum, id) => sum + (byId.get(id)?.qty ?? 0), 0),
        })),
    }
}

export async function GET(_request: Request, { params }: { params: Promise<{ code: string }> }) {
    try {
        const auth = await requireAdmin()
        if ('error' in auth) return auth.error
        const box = await findBox((await params).code)
        if (!box) return NextResponse.json({ success: false, error: '找不到此卡盒' }, { status: 404 })
        return NextResponse.json({ success: true, ...(await activeLinks(box.id)) })
    } catch (error) {
        return NextResponse.json({ success: false, error: error instanceof Error ? error.message : String(error) }, { status: 500 })
    }
}

export async function POST(request: Request, { params }: { params: Promise<{ code: string }> }) {
    try {
        const auth = await requireAdmin()
        if ('error' in auth) return auth.error

        const body = await request.json().catch(() => ({}))
        const groups = Number(body?.groups)
        if (!Number.isInteger(groups) || groups < 1 || groups > MAX_PICK_GROUPS) {
            return NextResponse.json({ success: false, error: `組數需為 1 ~ ${MAX_PICK_GROUPS}` }, { status: 400 })
        }
        const box = await findBox((await params).code)
        if (!box) return NextResponse.json({ success: false, error: '找不到此卡盒' }, { status: 404 })
        if (!box.allocatedAt) {
            return NextResponse.json({ success: false, error: '公布配卡後才能產生分卡連結' }, { status: 409 })
        }

        const members = await loadPickMembers(box.id)
        if (members.length === 0) return NextResponse.json({ success: false, error: '沒有群友配到卡' }, { status: 409 })
        const split = splitIntoGroups(members, groups)
        const expiresAt = endOfTaipeiDay()

        await prisma.$transaction(async (tx) => {
            await tx.pickLink.deleteMany({ where: { boxId: box.id } })
            await tx.pickLink.createMany({
                data: split.map((g, i) => ({
                    token: newPickToken(),
                    boxId: box.id,
                    groupNo: i + 1,
                    groupCount: split.length,
                    memberIds: g.map((m) => m.id),
                    firstNo: g[0].no,
                    expiresAt,
                    createdBy: auth.user.id,
                })),
            })
            await tx.auditLog.create({
                data: {
                    boxId: box.id,
                    actorUserId: auth.user.id,
                    actionType: 'PICK_LINKS_CREATE',
                    afterVal: { groups: split.length, members: members.length, expiresAt: expiresAt.toISOString() },
                },
            })
        })

        return NextResponse.json({
            success: true,
            message: split.length < groups ? `群友只有 ${members.length} 位，已切成 ${split.length} 組` : undefined,
            ...(await activeLinks(box.id)),
        })
    } catch (error) {
        return NextResponse.json({ success: false, error: error instanceof Error ? error.message : String(error) }, { status: 500 })
    }
}

export async function DELETE(_request: Request, { params }: { params: Promise<{ code: string }> }) {
    try {
        const auth = await requireAdmin()
        if ('error' in auth) return auth.error
        const box = await findBox((await params).code)
        if (!box) return NextResponse.json({ success: false, error: '找不到此卡盒' }, { status: 404 })
        const removed = await prisma.pickLink.deleteMany({ where: { boxId: box.id } })
        if (removed.count > 0) {
            await prisma.auditLog.create({
                data: { boxId: box.id, actorUserId: auth.user.id, actionType: 'PICK_LINKS_REVOKE', afterVal: { removed: removed.count } },
            })
        }
        return NextResponse.json({ success: true, message: '已停用分卡連結' })
    } catch (error) {
        return NextResponse.json({ success: false, error: error instanceof Error ? error.message : String(error) }, { status: 500 })
    }
}
