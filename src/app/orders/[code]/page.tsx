import { Suspense } from 'react'
import MyOrder from './my-order'

// 讀取 params 的 Client Component 必須包在 Suspense 內（同 /box/[code]）
export default function MyOrderPage() {
    return (
        <Suspense fallback={<div className="p-8 text-center text-gray-500">載入訂單中...</div>}>
            <MyOrder />
        </Suspense>
    )
}
