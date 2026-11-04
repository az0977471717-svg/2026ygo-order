import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { loadPickMembers } from '@/lib/pick-list'

// 分卡分組連結的內容（免登入、唯讀；proxy 的維護模式不擋，開盒時可能正開著維護）
// 只回傳這組群友的顯示名稱與配到的卡（依卡號排序）；連結不存在、已停用或過期 → 404
export async function GET(_request: Request, { params }: { params: Promise<{ token: string }> }) {
    try {
        const { token } = await params
        const link = await prisma.pickLink.findUnique({ where: { token } })
        if (!link || link.expiresAt <= new Date()) {
            return NextResponse.json(
                { success: false, error: '這個分卡連結已失效（過期、停用或重新分組），請向管理員索取新的連結' },
                { status: 404, headers: { 'Cache-Control': 'no-store' } }
            )
        }
        const box = await prisma.box.findUnique({ where: { id: link.boxId }, select: { code: true, name: true } })
        const all = await loadPickMembers(link.boxId)
        const byId = new Map(all.map((m) => [m.id, m]))
        // 依分組時的順序；之後沒配到卡的群友（例如退卡）就不列
        const members = link.memberIds
            .map((id) => byId.get(id))
            .filter((m) => !!m)
            .map(({ id: _id, ...m }) => m)

        return NextResponse.json(
            {
                success: true,
                box,
                groupNo: link.groupNo,
                groupCount: link.groupCount,
                firstNo: link.firstNo,
                lastNo: link.firstNo + link.memberIds.length - 1,
                expiresAt: link.expiresAt,
                members,
            },
            { headers: { 'Cache-Control': 'no-store' } }
        )
    } catch (error) {
        return NextResponse.json({ success: false, error: error instanceof Error ? error.message : String(error) }, { status: 500 })
    }
}
