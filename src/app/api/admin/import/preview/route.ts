import { NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/current-user'
import { parseCardText } from '@/lib/card-import'
import { WikiFetchError, fetchWikiText } from '@/lib/wiki-fetch'
import { lookupZhNames } from '@/lib/zh-names'

// 匯入卡表的預覽（不寫入資料庫）
// body: { url } 讀取遊戯王カードWiki 的卡盒頁面；或 { text } 貼上的卡表文字 / JSON
// 回傳解析出的卡片，並用日文卡名向百鴿查詢中文卡名（已有中文名的不覆蓋）
// 管理員在預覽確認、修改中文名後，再呼叫 /api/admin/import 寫入

const MAX_TEXT = 500_000

export async function POST(request: Request) {
    try {
        const auth = await requireAdmin()
        if ('error' in auth) return auth.error

        const body = await request.json().catch(() => ({}))
        const url = typeof body?.url === 'string' ? body.url.trim() : ''
        const text = typeof body?.text === 'string' ? body.text : ''
        if (!url && !text.trim()) {
            return NextResponse.json({ success: false, error: '請貼上 wiki 網址或卡表文字' }, { status: 400 })
        }
        if (text.length > MAX_TEXT) {
            return NextResponse.json({ success: false, error: '貼上的內容太長' }, { status: 400 })
        }

        const source = url ? await fetchWikiText(url) : text
        const rows = parseCardText(source)
        if (rows.length === 0) {
            return NextResponse.json(
                {
                    success: false,
                    error: url
                        ? '在這個頁面找不到卡表（需要「卡號 《卡名》 稀有度」這種格式的收錄卡片清單）'
                        : '找不到卡片資料。請貼上 wiki 的收錄卡片清單，或 JSON 陣列',
                },
                { status: 400 }
            )
        }

        const { names, failed } = await lookupZhNames(rows.filter((r) => !r.nameZh).map((r) => r.name))
        for (const r of rows) if (!r.nameZh) r.nameZh = names.get(r.name) ?? null

        return NextResponse.json({
            success: true,
            rows,
            zhLookupFailed: failed,
        })
    } catch (error: any) {
        if (error instanceof WikiFetchError) {
            return NextResponse.json({ success: false, error: error.message }, { status: 400 })
        }
        return NextResponse.json({ success: false, error: error.message }, { status: 500 })
    }
}
