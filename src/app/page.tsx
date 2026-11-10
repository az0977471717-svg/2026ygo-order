import { Suspense } from 'react'
import { getLobbyBoxes } from '@/lib/box/catalog'
import { getCurrentShopId } from '@/lib/core/shop'
import Lobby from './lobby'

// 大廳：卡盒列表在伺服器端讀取並快取（getLobbyBoxes），預先渲染成靜態頁
// 管理員新增卡盒、改時間、公布配卡時清除快取（lib/box/catalog.ts revalidateBox）

async function LobbyLoader() {
    const boxes = await getLobbyBoxes(await getCurrentShopId())
    return <Lobby boxes={boxes} />
}

export default function LobbyPage() {
    return (
        <Suspense fallback={<div className="p-8 text-center text-gray-500">載入團購大廳中...</div>}>
            <LobbyLoader />
        </Suspense>
    )
}
