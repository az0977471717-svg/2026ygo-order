'use client'

import { Suspense } from 'react'
import { useSearchParams } from 'next/navigation'
import AdminOnly from '@/app/admin/_components/admin-only'
import SellWizard from './sell-wizard'

// 賣這盒：只有管理員能用；?kind=preorder（單卡預購）或 stock（上架露天），流程見 sell-wizard.tsx
// 讀取 params 的 Client Component 必須包在 Suspense 內
// 離開再回來時 Next 會保留頁面狀態（Activity）：換 kind 時用 key 重新開始，不然會停在上一次的步驟
export default function SellPage() {
    return (
        <AdminOnly title="賣這盒">
            <Suspense fallback={<div className="p-8 text-center text-gray-500">載入中...</div>}>
                <SellByKind />
            </Suspense>
        </AdminOnly>
    )
}

function SellByKind() {
    const kind = useSearchParams().get('kind') === 'stock' ? 'STOCK' : 'PREORDER'
    return <SellWizard key={kind} kind={kind} />
}
