import { getCurrentShopId, shopSaleWhere } from '@/lib/core/shop'
import { NextResponse } from 'next/server'
import { prisma } from '@/lib/core/prisma'
import { requireStaff } from '@/lib/core/current-user'
import { MAX_PICK_GROUPS, endOfTaipeiDay, loadPickMembers, loadPickState, newPickToken, splitIntoGroups } from '@/lib/order/pick-list'
import { serverErrorMessage } from '@/lib/core/api-error'
import { BoxConflict, lockBox } from '@/lib/core/box-lock'

// 分卡分組連結（公布配卡後）
// - GET：目前有效的連結（每組的編號範圍、人數、張數）、後來加的（產生連結後才有的卡，最後再拿）、
//        numbers（群友 id → 編號，後台分卡清單顯示同一組編號）
// - POST { groups }：重新產生，舊連結全部失效；依人數平均切成 groups 組連續範圍
// - DELETE：停用這盒全部連結
// 連結本身免登入、唯讀（/pick/[token]），當天 23:59（台灣時間）失效

async function findBox(code: string) {
    // 這盒的販售（目前一盒一次販售）：id = 販售 id、boxId = 卡盒 id
    const sale = await prisma.sale.findFirst({
        where: await shopSaleWhere(code),
        select: { id: true, boxId: true, allocatedAt: true, box: { select: { code: true } } },
    })
    return sale && { id: sale.id, boxId: sale.boxId, code: sale.box.code, allocatedAt: sale.allocatedAt }
}

async function currentState(saleId: number) {
    const links = await prisma.pickLink.findMany({
        where: { saleId, expiresAt: { gt: new Date() } },
        orderBy: { groupNo: 'asc' },
    })
    const { numberOf, late, groupMembers } = await loadPickState(saleId, links)
    return {
        expiresAt: links[0]?.expiresAt ?? null,
        links: links.map((l) => {
            const members = groupMembers(l)
            return {
                groupNo: l.groupNo,
                groupCount: l.groupCount,
                token: l.token,
                firstNo: l.firstNo,
                lastNo: l.firstNo + l.memberIds.length - 1,
                memberCount: l.memberIds.length,
                qty: members.reduce((sum, m) => sum + m.qty, 0),
            }
        }),
        // 有連結時才有意義；沒有連結時後台依目前名稱順序編號
        late: links.length > 0 ? late : [],
        numbers: links.length > 0 ? Object.fromEntries(numberOf) : null,
    }
}

export async function GET(_request: Request, { params }: { params: Promise<{ code: string }> }) {
    try {
        const auth = await requireStaff()
        if ('error' in auth) return auth.error
        const box = await findBox((await params).code)
        if (!box) return NextResponse.json({ success: false, error: '找不到此卡盒' }, { status: 404 })
        return NextResponse.json({ success: true, ...(await currentState(box.id)) })
    } catch (error) {
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}

export async function POST(request: Request, { params }: { params: Promise<{ code: string }> }) {
    try {
        const auth = await requireStaff()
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
            // 鎖住這次販售後再檢查：已封存（不再變動）不能重新產生；已產生的連結照樣能用到當天 23:59
            const current = await lockBox(tx, box.id)
            if (current?.status === 'ARCHIVED') throw new BoxConflict('已封存的卡盒不能產生分卡連結')
            await tx.pickLink.deleteMany({ where: { saleId: box.id } })
            await tx.pickLink.createMany({
                data: split.map((g, i) => ({
                    token: newPickToken(),
                    saleId: box.id,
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
                    shopId: await getCurrentShopId(),
                    boxId: box.boxId,
                    saleId: box.id,
                    actorUserId: auth.user.id,
                    actionType: 'PICK_LINKS_CREATE',
                    afterVal: { groups: split.length, members: members.length, expiresAt: expiresAt.toISOString() },
                },
            })
        })

        return NextResponse.json({
            success: true,
            message: split.length < groups ? `群友只有 ${members.length} 位，已切成 ${split.length} 組` : undefined,
            ...(await currentState(box.id)),
        })
    } catch (error) {
        if (error instanceof BoxConflict) {
            return NextResponse.json({ success: false, error: error.message }, { status: error.status })
        }
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}

export async function DELETE(_request: Request, { params }: { params: Promise<{ code: string }> }) {
    try {
        const auth = await requireStaff()
        if ('error' in auth) return auth.error
        const box = await findBox((await params).code)
        if (!box) return NextResponse.json({ success: false, error: '找不到此卡盒' }, { status: 404 })
        const removed = await prisma.pickLink.deleteMany({ where: { saleId: box.id } })
        if (removed.count > 0) {
            await prisma.auditLog.create({
                data: { shopId: await getCurrentShopId(), boxId: box.boxId, saleId: box.id, actorUserId: auth.user.id, actionType: 'PICK_LINKS_REVOKE', afterVal: { removed: removed.count } },
            })
        }
        return NextResponse.json({ success: true, message: '已停用分卡連結' })
    } catch (error) {
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}
