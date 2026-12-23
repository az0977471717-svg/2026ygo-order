import { Suspense } from 'react'
import type { Metadata } from 'next'
import { boxShareInfo } from '@/lib/box/box-share'
import { notFound } from 'next/navigation'
import { getActiveBoxCodes, getBoxCatalog, getBoxPreorderHead, isValidBoxCode } from '@/lib/box/catalog'
import { getCurrentShopId } from '@/lib/core/shop'
import BoxTabs from './box-tabs'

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

// 貼到 LINE 群組時的預覽：盒名、代號、狀態說明與卡圖（lib/box/box-share）；直接用已快取的卡表，不多查資料庫
// 找不到或還沒開放的卡盒維持全站通用預覽（layout.tsx），不洩漏盒名
export async function generateMetadata({ params }: { params: Promise<{ code: string }> }): Promise<Metadata> {
    const { code } = await params
    if (!isValidBoxCode(code)) return {}
    const catalog = await getBoxCatalog(await getCurrentShopId(), code)
    const info = catalog && boxShareInfo(catalog, process.env.R2_PUBLIC_URL)
    if (!info) return {}
    return {
        title: info.title,
        description: info.description,
        openGraph: { title: info.title, description: info.description, images: [info.image], locale: 'zh_TW', type: 'website' },
    }
}

async function BoxCatalogLoader({ params }: { params: Promise<{ code: string }> }) {
    const { code } = await params
    // 代號格式不符就不查資料庫、不寫快取（避免快取穿透）
    if (!isValidBoxCode(code)) notFound()
    const shopId = await getCurrentShopId()
    // 單卡預購／群內現貨的卡表，和整盒預購；兩個都有時上方分頁切換，只有整盒預購（還沒匯入卡表）也能開
    const [catalog, boxHead] = await Promise.all([getBoxCatalog(shopId, code), getBoxPreorderHead(shopId, code)])
    if (!catalog && !boxHead) notFound()
    return <BoxTabs catalog={catalog} boxHead={boxHead} />
}

export default function BoxPage({ params }: { params: Promise<{ code: string }> }) {
    // params 在 Suspense 內讀取，未預先產生的卡盒可以先送出外殼
    return (
        <Suspense fallback={<div className="p-8 text-center text-gray-500">載入卡盒中...</div>}>
            <BoxCatalogLoader params={params} />
        </Suspense>
    )
}
