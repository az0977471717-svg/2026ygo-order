'use client'

import { Suspense } from 'react'
import AdminOnly from '@/app/admin/_components/admin-only'
import SellWizard from './sell-wizard'

// 賣這盒：只有管理員能用；?kind=preorder（單卡預購）或 stock（上架露天），流程見 sell-wizard.tsx
// 讀取 params 的 Client Component 必須包在 Suspense 內
export default function SellPage() {
    return (
        <AdminOnly title="賣這盒">
            <Suspense fallback={<div className="p-8 text-center text-gray-500">載入中...</div>}>
                <SellWizard />
            </Suspense>
        </AdminOnly>
    )
}
