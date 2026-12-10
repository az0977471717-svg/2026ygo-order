import { NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/core/current-user'
import { lookupZhNames } from '@/lib/box/zh-names'
import { serverErrorMessage } from '@/lib/core/api-error'

// 用日文卡名向百鴿查中文卡名（轉繁體）；加入型錄精靈分批呼叫，畫面顯示「查中文卡名 50 / 80」
// body: { names: string[] }（一次最多 MAX 個）→ { names: { 日文名: 中文名 }, failed }
const MAX = 50

export async function POST(request: Request) {
    try {
        const auth = await requireAdmin()
        if ('error' in auth) return auth.error

        const body = await request.json().catch(() => ({}))
        const list: unknown[] = Array.isArray(body?.names) ? body.names : []
        const names = list.filter((n): n is string => typeof n === 'string' && n.length > 0 && n.length <= 200)
        if (names.length === 0 || names.length > MAX) {
            return NextResponse.json({ success: false, error: `一次查 1～${MAX} 個卡名` }, { status: 400 })
        }
        const result = await lookupZhNames(names)
        return NextResponse.json({ success: true, names: Object.fromEntries(result.names), failed: result.failed })
    } catch (error) {
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}
