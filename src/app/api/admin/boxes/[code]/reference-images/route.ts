import { shopBoxWhere } from '@/lib/core/shop'
import { NextResponse } from 'next/server'
import { prisma } from '@/lib/core/prisma'
import { requireAdmin } from '@/lib/core/current-user'
import { serverErrorMessage } from '@/lib/core/api-error'
import { YugipediaBlocked, planReferenceImages } from '@/lib/box/yugipedia-fetch'
import { hasWikiImport } from '@/lib/box/category'

// 補參考卡圖（第一步）：卡盒裡還沒有卡圖的卡，一次查好各卡在 Yugipedia 的日版卡圖網址
// 回傳 { items: [{ cardId, cardNumber, url }], notFound: [{ cardNumber, reason }], mismatch: [{ cardNumber, reason }] }
// mismatch：卡號與卡名不符（Yugipedia 這個卡號的日文卡名和卡表不同，卡表可能排錯），不補圖
//   每筆另外帶 cardId、name（卡表的日文卡名）、yugipediaName、ordered（有沒有人訂），給「套用 Yugipedia 卡名」用
// 之後由瀏覽器一張一張代抓（/api/admin/import/yugipedia-image）、縮圖、存成卡圖（/api/admin/cards/[id]/image）
// 對方網站拒絕時回 503，瀏覽器整批停下
// 只有管理員能用

export async function POST(_request: Request, { params }: { params: Promise<{ code: string }> }) {
    try {
        const auth = await requireAdmin()
        if ('error' in auth) return auth.error

        const box = await prisma.box.findUnique({ where: await shopBoxWhere((await params).code), select: { id: true, mode: true, category: true } })
        if (!box) return NextResponse.json({ success: false, error: '找不到此卡盒' }, { status: 404 })
        if (!hasWikiImport(box)) return NextResponse.json({ success: false, error: '周邊不支援從 Yugipedia 補參考卡圖' }, { status: 400 })

        const cards = await prisma.card.findMany({
            where: { boxId: box.id, imageUrl: null },
            orderBy: { cardNumber: 'asc' },
            select: { id: true, cardNumber: true, name: true, skus: { select: { _count: { select: { tickets: true } } } } },
        })
        if (cards.length === 0) return NextResponse.json({ success: true, items: [], notFound: [], mismatch: [] })

        const plan = await planReferenceImages(cards)
        const items: { cardId: number; cardNumber: string; url: string }[] = []
        const notFound: { cardNumber: string; reason: string }[] = []
        const mismatch: { cardId: number; cardNumber: string; reason: string; name: string; yugipediaName: string; ordered: boolean }[] = []
        for (const c of cards) {
            const p = plan.get(c.cardNumber.trim().toUpperCase()) ?? { reason: '查不到' }
            if ('url' in p) items.push({ cardId: c.id, cardNumber: c.cardNumber, url: p.url })
            else if (p.mismatch)
                mismatch.push({
                    cardId: c.id,
                    cardNumber: c.cardNumber,
                    reason: p.reason,
                    name: c.name,
                    yugipediaName: p.yugipediaName ?? '',
                    ordered: c.skus.some((s) => s._count.tickets > 0),
                })
            else notFound.push({ cardNumber: c.cardNumber, reason: p.reason })
        }
        return NextResponse.json({ success: true, items, notFound, mismatch })
    } catch (error) {
        if (error instanceof YugipediaBlocked) return NextResponse.json({ success: false, error: error.message }, { status: 503 })
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}
