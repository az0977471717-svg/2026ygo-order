import { Suspense } from 'react'
import AdminOrders from './admin-orders'

// 讀取 params 的 Client Component 必須包在 Suspense 內（同 /box/[code]）
export default function AdminOrdersPage() {
    return (
        <Suspense fallback={<div className="p-8 text-center text-gray-500">載入訂購明細中...</div>}>
            <AdminOrders />
        </Suspense>
    )
}
