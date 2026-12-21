import { NextResponse } from 'next/server'
import { getCurrentShopId } from '@/lib/core/shop'
import { getLobbyLeftovers } from '@/lib/order/lobby-leftovers'
import { serverErrorMessage } from '@/lib/core/api-error'

// 大廳「剩卡加購」卡盒的剩餘張數（快取 3 秒，有人買剩卡等變動時主動清除，見 lib/order/lobby-leftovers）
// 回傳 { [卡盒代號]: { total, byRarity: [稀有度, 張數][] } }
// 卡盒頁本來就公開剩餘張數（/api/box/[code]），這裡不需要登入
export async function GET() {
    try {
        return NextResponse.json({ success: true, leftovers: await getLobbyLeftovers(await getCurrentShopId()) })
    } catch (error: unknown) {
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}
