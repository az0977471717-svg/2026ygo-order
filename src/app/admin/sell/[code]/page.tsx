'use client'

import { Suspense, useEffect } from 'react'
import { useParams, useRouter, useSearchParams } from 'next/navigation'
import AdminOnly from '@/app/admin/_components/admin-only'
import SellWizard from './sell-wizard'

// 賣這盒：只有管理員能用；單卡預購的流程見 sell-wizard.tsx
// 舊的 ?kind=stock（上架露天）改到露天・庫存頁補手上現貨：導過去
// 讀取 params 的 Client Component 必須包在 Suspense 內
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
    const stock = useSearchParams().get('kind') === 'stock'
    const { code } = useParams<{ code: string }>()
    const router = useRouter()
    useEffect(() => {
        if (stock) router.replace(`/admin/ruten/${encodeURIComponent(code)}`)
    }, [stock, code, router])
    if (stock) return <div className="p-8 text-center text-gray-500">載入中...</div>
    return <SellWizard />
}
