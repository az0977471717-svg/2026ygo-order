'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { useParams, useRouter, useSearchParams } from 'next/navigation'
import AdminHeader, { adminHome } from '@/app/admin/_components/admin-header'
import type { BoxSummary } from '@/app/admin/_components/box-list'
import { useIsAdmin } from '@/app/admin/_components/use-role'
import { activeStock, leftoverRutenMissing, preorderOf } from '@/lib/box/box-sales'
import { isItemMode } from '@/lib/box/category'
import RutenExport from './ruten-export'
import RutenSwitcher from './ruten-switcher'

// 露天頁的入口：先讀這盒有哪些販售，決定要看哪一種露天，上面放切換（ruten-switcher）
// - ?sale=ID：那一次（露天上架，或單卡預購）
// - 沒帶 ?sale：有單卡預購 → 剩卡轉露天；沒有 → 進行中的露天上架；都沒有 → 「這盒目前沒有在露天賣」
// - 剩卡轉露天照流程上鎖：公布配卡、定版都做完才顯示導出（lib/box/box-sales leftoverRutenMissing）
export default function RutenGate() {
    const { code } = useParams<{ code: string }>()
    const saleParam = useSearchParams().get('sale')
    const router = useRouter()
    const admin = useIsAdmin() === true
    const [box, setBox] = useState<BoxSummary | null | undefined>(undefined)
    const [error, setError] = useState('')

    useEffect(() => {
        let ignore = false
        fetch(`/api/admin/nav-counts?box=${encodeURIComponent(code)}`)
            .then((r) => r.json())
            .then((d) => {
                if (ignore) return
                setBox(d.success ? d.box : null)
                setError(d.success ? '' : d.error)
            })
            .catch(() => !ignore && (setBox(null), setError('載入失敗，請確認網路狀態')))
        return () => {
            ignore = true
        }
    }, [code])

    const preorder = box ? preorderOf(box) : null
    const stock = box ? activeStock(box) : null
    const current = box ? (saleParam ? (box.sales.find((s) => String(s.id) === saleParam) ?? null) : preorder) : null

    // 沒開單卡預購、沒帶 ?sale：直接到進行中的露天上架
    useEffect(() => {
        if (box && !saleParam && !preorder && stock) router.replace(`/admin/ruten/${encodeURIComponent(code)}?sale=${stock.id}`)
    }, [box, saleParam, preorder, stock, code, router])

    if (box === undefined || (box && !saleParam && !preorder && stock)) return <div className="p-8 text-center text-gray-500">載入中...</div>

    const switcher = box && <RutenSwitcher box={box} current={current} admin={admin} />
    const shell = (body: React.ReactNode) => (
        <main className="min-h-screen bg-gray-100 pb-12 text-gray-800">
            <AdminHeader title="🛒 露天" backHref={adminHome(code)} />
            <div className="max-w-2xl mx-auto p-4 space-y-4">
                {switcher}
                {body}
            </div>
        </main>
    )

    if (!box) return shell(<p className="p-8 text-center text-gray-500">{error || '找不到此卡盒'}</p>)
    if (saleParam && !current) return shell(<p className="p-8 text-center text-gray-500">找不到這次販售</p>)

    // 兩種都沒有
    if (!current) {
        return shell(
            <div className="bg-white rounded-xl border p-6 text-center space-y-3">
                <p className="text-sm text-gray-600">{isItemMode(box) ? '這個周邊目前沒有在露天賣。' : '這盒目前沒有在露天賣。'}</p>
                {admin && (
                    <Link href={`/admin/sell/${encodeURIComponent(code)}?kind=stock`} className="inline-block bg-slate-800 text-white text-sm font-bold px-4 py-2 rounded-lg">
                        ＋ 上架露天（手上現貨）
                    </Link>
                )}
            </div>
        )
    }

    // 剩卡轉露天還沒到
    const missing = current.kind === 'PREORDER' ? leftoverRutenMissing(current) : []
    if (missing.length > 0) {
        const enc = encodeURIComponent(code)
        const target = missing[0] === 'allocate' ? { href: `/admin/opening/${enc}`, label: '去開盒配卡' } : { href: `/admin/bills/${enc}`, label: '去定價定版' }
        return shell(
            <div className="bg-gray-50 border rounded-xl p-5 text-center space-y-3 text-sm text-gray-700">
                <p className="font-bold">剩卡轉露天要等前面做完</p>
                <p className="text-xs leading-relaxed">
                    剩卡是「配完群友、價格定好」之後剩下的卡：
                    <br />
                    {missing.includes('allocate') ? '⬜' : '✅'} 開盒配卡、公布配卡　{missing.includes('lock') ? '⬜' : '✅'} 定價、定版價格
                </p>
                <Link href={target.href} className="inline-block bg-blue-600 text-white text-sm font-bold px-4 py-2 rounded-lg">
                    {target.label}
                </Link>
            </div>
        )
    }

    return <RutenExport key={current.id} switcher={switcher} />
}
