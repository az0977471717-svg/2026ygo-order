import { NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/core/current-user'
import { MAX_MAINTENANCE_MESSAGE, setMaintenance } from '@/lib/core/maintenance'
import { serverErrorMessage } from '@/lib/core/api-error'

// 開啟 / 關閉系統維護模式  body: { on: boolean, message?: string }
// 開啟後只有已核准的管理員能使用，其他人看到「系統維護中」（src/proxy.ts）；開關都寫入操作紀錄
export async function POST(request: Request) {
    try {
        const auth = await requireAdmin()
        if ('error' in auth) return auth.error

        const body = await request.json().catch(() => ({}))
        if (typeof body?.on !== 'boolean') {
            return NextResponse.json({ success: false, error: '參數錯誤' }, { status: 400 })
        }
        const message = typeof body.message === 'string' ? body.message.trim() : ''
        if (message.length > MAX_MAINTENANCE_MESSAGE) {
            return NextResponse.json({ success: false, error: `維護說明限 ${MAX_MAINTENANCE_MESSAGE} 字` }, { status: 400 })
        }

        await setMaintenance(body.on, message || null, auth.user.id)
        return NextResponse.json({
            success: true,
            message: body.on ? '已開啟維護模式，玩家目前無法使用（數秒內全部生效）' : '已關閉維護模式，玩家可以正常使用',
        })
    } catch (error) {
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}
