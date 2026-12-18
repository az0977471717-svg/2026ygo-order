import { shopBoxWhere } from '@/lib/core/shop'
import { NextResponse } from 'next/server'
import { prisma } from '@/lib/core/prisma'
import { requireAdmin } from '@/lib/core/current-user'
import { serverErrorMessage } from '@/lib/core/api-error'
import { compareCardList, setCodeOf } from '@/lib/box/yugipedia'
import { YugipediaBlocked, listSetCardNumbers, resolveCardPages } from '@/lib/box/yugipedia-fetch'
import { hasWikiImport } from '@/lib/box/category'

// 「用 Yugipedia 檢查卡表」：卡表和 Yugipedia 收錄的卡號、日文卡名比對（只讀，不改資料）
// - 卡盒代號取自卡表裡的日版卡號（CH03-JP001 → CH03），通常只有一個
// - 回傳 { yugipediaCount, setCodes, missing, extra, mismatch, unchecked }（意思見 lib/box/yugipedia compareCardList）
//   mismatch 每筆帶 cardId、ordered（有沒有人訂），可以接著套用 Yugipedia 卡名（reference-names）
// - 一盒約 60 張：卡號清單 1 個請求、卡號與卡名頁各 2 個，對方網站拒絕時回 503
// - 預購中的新盒 Yugipedia 可能還沒收錄完整，結果只當提醒
// 只有管理員能用

const MAX_SET_CODES = 5

export async function POST(_request: Request, { params }: { params: Promise<{ code: string }> }) {
    try {
        const auth = await requireAdmin()
        if ('error' in auth) return auth.error

        const box = await prisma.box.findUnique({ where: await shopBoxWhere((await params).code), select: { id: true, mode: true, category: true } })
        if (!box) return NextResponse.json({ success: false, error: '找不到此卡盒' }, { status: 404 })
        if (!hasWikiImport(box)) return NextResponse.json({ success: false, error: '周邊不支援用 Yugipedia 檢查卡表' }, { status: 400 })

        const cards = await prisma.card.findMany({
            where: { boxId: box.id },
            orderBy: { cardNumber: 'asc' },
            select: { id: true, cardNumber: true, name: true, skus: { select: { _count: { select: { tickets: true } } } } },
        })
        const setCodes = [...new Set(cards.map((c) => setCodeOf(c.cardNumber)).filter((s): s is string => !!s))]
        if (setCodes.length === 0) {
            return NextResponse.json({ success: false, error: '卡表裡沒有日版卡號（例 CH03-JP001），無法和 Yugipedia 比對' }, { status: 400 })
        }
        if (setCodes.length > MAX_SET_CODES) {
            return NextResponse.json({ success: false, error: `卡表裡有 ${setCodes.length} 種卡號開頭，超過 ${MAX_SET_CODES} 種，請確認沒有匯錯盒` }, { status: 400 })
        }

        const numbers: string[] = []
        for (const s of setCodes) numbers.push(...(await listSetCardNumbers(s)))
        const pages = await resolveCardPages(numbers)
        const yugipedia = new Map(numbers.map((n) => [n, pages.get(n)?.ja ?? null]))

        const result = compareCardList(
            cards.map((c) => ({ cardId: c.id, cardNumber: c.cardNumber, name: c.name, ordered: c.skus.some((s) => s._count.tickets > 0) })),
            yugipedia
        )
        return NextResponse.json({ success: true, yugipediaCount: numbers.length, setCodes, ...result })
    } catch (error) {
        if (error instanceof YugipediaBlocked) return NextResponse.json({ success: false, error: error.message }, { status: 503 })
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}
