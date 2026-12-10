import { NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/core/current-user'
import { WikiFetchError, fetchWikiText } from '@/lib/box/wiki-fetch'
import { parseWikiPackInfo } from '@/lib/box/wiki-search'
import { parseCardText } from '@/lib/box/card-import'
import { findOfficialProductUrl } from '@/lib/box/official-fetch'
import { serverErrorMessage } from '@/lib/core/api-error'

// 加入型錄精靈的「是這盒嗎？」：讀一次 wiki 卡盒頁面，同時拿到卡盒資料與卡表（還沒建卡盒、不寫資料庫、不查中文名）
// body: { url }（只接受 yugioh-wiki.net）
// → { code, releaseDate, officialUrl, rows, skipped }
// - code / releaseDate：wiki 寫的略號與發售日，讀不到是 null（精靈再用卡號開頭補代號、請管理員填發售日）
// - officialUrl：有略號時確認官方商品頁存在才回傳
// - rows：卡表（中文名在匯入那一步再分批查，畫面才能顯示進度）
export async function POST(request: Request) {
    try {
        const auth = await requireAdmin()
        if ('error' in auth) return auth.error

        const body = await request.json().catch(() => ({}))
        const url = typeof body?.url === 'string' ? body.url.trim() : ''
        if (!url) return NextResponse.json({ success: false, error: '缺少 wiki 網址' }, { status: 400 })

        const text = await fetchWikiText(url)
        const info = parseWikiPackInfo(text)
        const { rows, skipped } = parseCardText(text)
        const officialUrl = info.code ? await findOfficialProductUrl(info.code) : null
        return NextResponse.json({ success: true, ...info, officialUrl, rows, skipped })
    } catch (error) {
        if (error instanceof WikiFetchError) {
            return NextResponse.json({ success: false, error: error.message }, { status: 400 })
        }
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}
