'use client'

import { Suspense } from 'react'
import { useSearchParams } from 'next/navigation'
import AdminOnly from '@/app/admin/_components/admin-only'
import AddCatalog from './add-catalog'

// 加入型錄：只有管理員能用，助手打開時顯示說明；流程見 add-catalog.tsx
// 離開再回來時 Next 會保留頁面狀態（Activity）：網址參數（?q= 簡稱、?wiki= 頁面）不同時用 key 重新開始
export default function AddCatalogPage() {
    return (
        <AdminOnly title="＋ 新增型錄 / 周邊">
            <Suspense fallback={<div className="p-8 text-center text-gray-500">載入中...</div>}>
                <AddCatalogByParams />
            </Suspense>
        </AdminOnly>
    )
}

function AddCatalogByParams() {
    const params = useSearchParams()
    return <AddCatalog key={params.toString()} params={params} />
}
