import { Suspense } from 'react'
import AdminBoxPreorder from './admin-box-preorder'

// 讀取 params 的 Client Component 必須包在 Suspense 內（同 /admin/orders/[code]）
export default function AdminBoxPreorderPage() {
    return (
        <Suspense fallback={<div className="p-8 text-center text-gray-500">載入整盒預購中...</div>}>
            <AdminBoxPreorder />
        </Suspense>
    )
}
