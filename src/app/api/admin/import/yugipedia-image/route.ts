import { NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/core/current-user'
import { serverErrorMessage } from '@/lib/core/api-error'
import { YugipediaBlocked, fetchYugipediaImage } from '@/lib/box/yugipedia-fetch'

// 補參考卡圖（第二步）：代抓一張 Yugipedia 原圖給瀏覽器縮圖（瀏覽器不能直接讀別的網站的圖做處理）
// GET ?url=  只接受 img.yugipedia.com 的原圖網址（見 lib/box/yugipedia isYugipediaImageUrl），有大小上限
// 對方網站拒絕時回 503，瀏覽器整批停下；其他錯誤（例如這張圖不見了）回 502，瀏覽器略過這張
// 只有管理員能用

export async function GET(request: Request) {
    try {
        const auth = await requireAdmin()
        if ('error' in auth) return auth.error

        const url = new URL(request.url).searchParams.get('url') ?? ''
        const { body, contentType } = await fetchYugipediaImage(url)
        return new NextResponse(body, { headers: { 'Content-Type': contentType, 'Cache-Control': 'no-store' } })
    } catch (error) {
        if (error instanceof YugipediaBlocked) return NextResponse.json({ success: false, error: error.message }, { status: 503 })
        const message = error instanceof Error && !(error instanceof TypeError) ? error.message : serverErrorMessage(error)
        return NextResponse.json({ success: false, error: message }, { status: 502 })
    }
}
