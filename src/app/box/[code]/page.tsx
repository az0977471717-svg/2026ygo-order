import { Suspense } from 'react'
import BoxOrder from './box-order'

// 開啟 cacheComponents 後，動態路由參數 [code] 在建置時未知，
// 讀取 params 的 Client Component 必須包在 Suspense 內，否則 build 會失敗
export default function BoxPage() {
    return (
        <Suspense fallback={<div className="p-8 text-center text-gray-500">載入卡盒中...</div>}>
            <BoxOrder />
        </Suspense>
    )
}
