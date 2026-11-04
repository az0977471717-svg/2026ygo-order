import { Suspense } from 'react'
import Bills from './bills'

// 讀取 params 的 Client Component 必須包在 Suspense 內（同 /box/[code]）
export default function BillsPage() {
    return (
        <Suspense fallback={<div className="p-8 text-center text-gray-500">載入費用資料中...</div>}>
            <Bills />
        </Suspense>
    )
}
