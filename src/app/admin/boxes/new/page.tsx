'use client'

import AdminOnly from '@/app/admin/_components/admin-only'
import AddCatalog from './add-catalog'

// 加入型錄：只有管理員能用，助手打開時顯示說明；流程見 add-catalog.tsx
export default function AddCatalogPage() {
    return (
        <AdminOnly title="＋ 加入型錄">
            <AddCatalog />
        </AdminOnly>
    )
}
