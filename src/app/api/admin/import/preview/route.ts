import { shopBoxWhere } from '@/lib/core/shop'
import { NextResponse } from 'next/server'
import { prisma } from '@/lib/core/prisma'
import { requireAdmin } from '@/lib/core/current-user'
import { parseCardText, type PreviewRow } from '@/lib/box/card-import'
import { WikiFetchError, fetchWikiText } from '@/lib/box/wiki-fetch'
import { lookupZhNames } from '@/lib/box/zh-names'
import { serverErrorMessage } from '@/lib/core/api-error'
import { isItemMode } from '@/lib/box/category'

// 匯入卡表的預覽（不寫入資料庫）
// body: { boxCode, url } 讀取遊戯王カードWiki 的卡盒頁面；或 { boxCode, text } 貼上的卡表文字 / JSON
// 回傳解析出的卡片，並用日文卡名向百鴿查詢中文卡名
// 每一列帶上卡盒裡同卡號的現況（existing）：已有中文名的預設保留原本的，由管理員在預覽決定要不要改用這次讀到的
// 已有的卡顯示卡盒裡現有的稀有度：匯入不會替已有的卡新增稀有度（見 /api/admin/import），卡表多出的不列，免得以為會加進去
// 管理員在預覽確認、修改中文名後，再呼叫 /api/admin/import 寫入

const MAX_TEXT = 500_000

export async function POST(request: Request) {
    try {
        const auth = await requireAdmin()
        if ('error' in auth) return auth.error

        const body = await request.json().catch(() => ({}))
        const boxCode = typeof body?.boxCode === 'string' ? body.boxCode : ''
        const url = typeof body?.url === 'string' ? body.url.trim() : ''
        const text = typeof body?.text === 'string' ? body.text : ''
        if (!url && !text.trim()) {
            return NextResponse.json({ success: false, error: '請貼上 wiki 網址或卡表文字' }, { status: 400 })
        }
        if (text.length > MAX_TEXT) {
            return NextResponse.json({ success: false, error: '貼上的內容太長' }, { status: 400 })
        }
        const box = boxCode ? await prisma.box.findUnique({ where: await shopBoxWhere(boxCode), select: { id: true, mode: true } }) : null
        if (!box) return NextResponse.json({ success: false, error: '找不到指定的卡盒代號' }, { status: 404 })
        if (isItemMode(box)) return NextResponse.json({ success: false, error: '周邊不支援匯入卡表' }, { status: 400 })

        const source = url ? await fetchWikiText(url) : text
        const { rows: parsed, skipped, jsonError } = parseCardText(source)
        if (parsed.length === 0) {
            const example = skipped.length > 0 ? `\n\n沒認出來的例如：\n${skipped.slice(0, 3).join('\n')}` : ''
            return NextResponse.json(
                {
                    success: false,
                    error:
                        jsonError ??
                        (url
                            ? '在這個頁面找不到卡表（需要「卡號 《卡名》 稀有度」這種格式的收錄卡片清單）'
                            : '找不到卡片資料。wiki 文字每行要是「卡號 《卡名》 稀有度」；JSON 要是陣列，每張卡有 cardNumber、name') + example,
                },
                { status: 400 }
            )
        }

        // 貼上的資料沒寫中文名的，向百鴿查
        const { names, failed } = await lookupZhNames(parsed.filter((r) => !r.nameZh).map((r) => r.name))

        const existingCards = await prisma.card.findMany({
            where: { boxId: box.id, cardNumber: { in: parsed.map((r) => r.cardNumber) } },
            select: { cardNumber: true, nameZh: true, skus: { select: { rarity: true }, orderBy: { id: 'asc' } } },
        })
        const existingByNumber = new Map(existingCards.map((c) => [c.cardNumber, c]))

        const rows: PreviewRow[] = parsed.map((r) => {
            const incomingZh = r.nameZh ?? names.get(r.name) ?? null
            const card = existingByNumber.get(r.cardNumber)
            if (!card) return { ...r, incomingZh, existing: null, nameZh: incomingZh }
            const existing = { zh: card.nameZh }
            return { ...r, rarities: card.skus.map((s) => s.rarity), unknownRarities: [], incomingZh, existing, nameZh: existing.zh ?? incomingZh }
        })

        return NextResponse.json({
            success: true,
            rows,
            skipped,
            zhLookupFailed: failed,
        })
    } catch (error) {
        if (error instanceof WikiFetchError) {
            return NextResponse.json({ success: false, error: error.message }, { status: 400 })
        }
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}
