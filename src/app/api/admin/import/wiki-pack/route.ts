import { NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/core/current-user'
import { WikiFetchError, fetchWikiPackInfo } from '@/lib/box/wiki-fetch'
import { serverErrorMessage } from '@/lib/core/api-error'
import { findOfficialProductUrl } from '@/lib/box/official-fetch'

// 新增卡盒時選了 wiki 卡盒頁面：讀出發售日與略號（卡號開頭），自動帶入新增表單
// body: { url }（只接受 yugioh-wiki.net）→ { releaseDate: 'YYYY-MM-DD' | null, code: string | null, officialUrl: string | null }
// - officialUrl：有略號時，確認官方商品頁（代號小寫的網址）存在才回傳
// 讀不到不算錯誤（回 null，管理員自己填）；只在管理員點選卡盒時連一次 wiki（與官方網站）
export async function POST(request: Request) {
    try {
        const auth = await requireAdmin()
        if ('error' in auth) return auth.error

        const body = await request.json().catch(() => ({}))
        const url = typeof body?.url === 'string' ? body.url.trim() : ''
        if (!url) return NextResponse.json({ success: false, error: '缺少 wiki 網址' }, { status: 400 })

        const info = await fetchWikiPackInfo(url)
        const officialUrl = info.code ? await findOfficialProductUrl(info.code) : null
        return NextResponse.json({ success: true, ...info, officialUrl })
    } catch (error) {
        if (error instanceof WikiFetchError) {
            return NextResponse.json({ success: false, error: error.message }, { status: 400 })
        }
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}
