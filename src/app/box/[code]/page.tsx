import { Suspense } from 'react'
import { notFound } from 'next/navigation'
import { getActiveBoxCodes, getBoxCatalog, isValidBoxCode } from '@/lib/box/catalog'
import { getCurrentShopId } from '@/lib/core/shop'
import BoxOrder from './box-order'

// 卡盒頁：卡表在伺服器端讀取並快取（getBoxCatalog），預先渲染進頁面
// - 建置時預先產生還能下單的卡盒；其他卡盒第一次被造訪時產生並存入快取
// - 管理員匯入卡表 / 改時間 / 公布配卡時清除該卡盒的快取（lib/box/catalog.ts revalidateBox）

// Cache Components 規定 generateStaticParams 至少回傳一筆；
// 沒有卡盒或建置時連不到資料庫時，用一個不存在的代號（頁面會回 404）
const PLACEHOLDER = '__none__'

export async function generateStaticParams() {
    try {
        const codes = await getActiveBoxCodes(await getCurrentShopId())
        return codes.length > 0 ? codes.map((code) => ({ code })) : [{ code: PLACEHOLDER }]
    } catch (e) {
        console.error('generateStaticParams: 讀取卡盒失敗，改為第一次造訪時產生', e)
        return [{ code: PLACEHOLDER }]
    }
}

async function BoxCatalogLoader({ params }: { params: Promise<{ code: string }> }) {
    const { code } = await params
    // 代號格式不符就不查資料庫、不寫快取（避免快取穿透）
    if (!isValidBoxCode(code)) notFound()
    const catalog = await getBoxCatalog(await getCurrentShopId(), code)
    if (!catalog) notFound()
    return <BoxOrder catalog={catalog} />
}

export default function BoxPage({ params }: { params: Promise<{ code: string }> }) {
    // params 在 Suspense 內讀取，未預先產生的卡盒可以先送出外殼
    return (
        <Suspense fallback={<div className="p-8 text-center text-gray-500">載入卡盒中...</div>}>
            <BoxCatalogLoader params={params} />
        </Suspense>
    )
}
