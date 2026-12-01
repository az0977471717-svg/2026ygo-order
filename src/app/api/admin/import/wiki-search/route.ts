import { NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/core/current-user'
import { WikiFetchError, searchWikiPacks } from '@/lib/box/wiki-fetch'
import { serverErrorMessage } from '@/lib/core/api-error'

// 匯入卡表：用 wiki 的站內搜尋找卡盒頁面，讓管理員用點的選，不用自己去 wiki 複製網址
// body: { query }（卡號開頭例 IMPH，或卡盒英文 / 日文名稱）→ { packs: [{ title, url }] }，找不到時是空陣列
// 規則見 lib/box/wiki-search；只在管理員按「搜尋」時連一次 wiki

const MAX_QUERY = 100

export async function POST(request: Request) {
    try {
        const auth = await requireAdmin()
        if ('error' in auth) return auth.error

        const body = await request.json().catch(() => ({}))
        const query = typeof body?.query === 'string' ? body.query.trim() : ''
        if (!query) return NextResponse.json({ success: false, error: '請輸入卡號開頭或卡盒名稱' }, { status: 400 })
        if (query.length > MAX_QUERY) return NextResponse.json({ success: false, error: '搜尋字太長' }, { status: 400 })

        const packs = await searchWikiPacks(query)
        return NextResponse.json({ success: true, packs })
    } catch (error) {
        if (error instanceof WikiFetchError) {
            return NextResponse.json({ success: false, error: '搜尋 wiki 失敗（連線逾時或被拒絕），可以稍後再試，或在下面直接貼 wiki 網址' }, { status: 400 })
        }
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}
