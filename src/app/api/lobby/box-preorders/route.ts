import { NextResponse } from 'next/server'
import { getCurrentShopId } from '@/lib/core/shop'
import { serverErrorMessage } from '@/lib/core/api-error'
import { loadLobbyBoxSales } from '@/lib/box-preorder/player-view'

// 大廳的整盒預購（即時，不快取）：全團盒數與進度條每次載入都是最新的，群友喊盒後不用等快取更新
export async function GET() {
    try {
        return NextResponse.json({ success: true, boxes: await loadLobbyBoxSales(await getCurrentShopId()) })
    } catch (error) {
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}
