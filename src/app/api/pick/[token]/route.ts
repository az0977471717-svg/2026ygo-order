import { NextResponse } from 'next/server'
import { prisma } from '@/lib/core/prisma'
import { loadPickState } from '@/lib/order/pick-list'
import { serverErrorMessage } from '@/lib/core/api-error'

// 分卡分組連結的內容（免登入、唯讀；proxy 的維護模式不擋，開盒時可能正開著維護）
// 只回傳這組群友的顯示名稱與「產生連結時就已經配到」的卡（依卡號排序），編號固定
// 之後才有的卡（買剩卡、代加）列在後台的「後來加的」，最後再拿，不出現在這裡
// 連結不存在、已停用或過期 → 404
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
        const sale = await prisma.sale.findUnique({ where: { id: link.saleId }, select: { box: { select: { code: true, name: true } } } })
        const box = sale?.box ?? null
        const { groupMembers } = await loadPickState(link.saleId, [link])
        const members = groupMembers(link).map(({ id: _id, ...m }) => m)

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
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}
