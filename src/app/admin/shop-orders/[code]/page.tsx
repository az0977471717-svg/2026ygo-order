import { Suspense } from 'react'
import AdminShopOrders from './admin-shop-orders'

// 讀取 params 的 Client Component 必須包在 Suspense 內（同 /admin/orders/[code]）
export default function AdminShopOrdersPage() {
    return (
        <Suspense fallback={<div className="p-8 text-center text-gray-500">載入群內現貨訂單中...</div>}>
            <AdminShopOrders />
        </Suspense>
    )
}
