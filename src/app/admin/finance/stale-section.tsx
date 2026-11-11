'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { formatPrice } from '@/lib/order/bill'

// 財務頁「放太久沒處理」（/api/admin/overdue，規則見 lib/order/overdue-rules）
// - 定版超過 7 天還沒結帳的群友（包含結帳後買的剩卡還沒補結帳），依天數由多到少
// - 開立超過 7 天還沒結清的退款 / 補收（在下方「未結清」處理）
// 只是提醒，不判逾期、不擋任何操作；沒有要提醒的就不顯示

type Unpaid = {
    userId: string
    userName: string
    boxCode: string
    boxName: string
    qty: number
    supplement: boolean
    pendingReturn: boolean
    days: number
}
type StaleAdjustment = { id: number; amount: number; reason: string; userName: string; boxCode: string; days: number }

export default function StaleSection() {
    const [data, setData] = useState<{ unpaid: Unpaid[]; adjustments: StaleAdjustment[] } | null>(null)

    useEffect(() => {
        let ignore = false
        fetch('/api/admin/overdue')
            .then((r) => r.json())
            .then((d) => {
                if (!ignore && d.success) setData({ unpaid: d.unpaid, adjustments: d.adjustments })
            })
            .catch((e) => console.error(e))
        return () => {
            ignore = true
        }
    }, [])

    useEffect(() => {
        // 從後台首頁的提醒點進來（/admin/finance#stale）：載入後捲到這裡
        if (data && window.location.hash === '#stale') document.getElementById('stale')?.scrollIntoView({ block: 'start' })
    }, [data])

    if (!data || data.unpaid.length + data.adjustments.length === 0) return null

    return (
        <section id="stale" className="bg-amber-50 rounded-xl border border-amber-300 scroll-mt-28">
            <h2 className="px-4 pt-3 pb-1 font-bold text-sm text-amber-900">⏰ 放太久沒處理（超過 7 天）</h2>
            <p className="px-4 pb-2 text-[11px] text-amber-800">只是提醒；系統只知道群友有沒有按「結帳」，有沒有付錢請自行確認。</p>

            {data.unpaid.length > 0 && (
                <div className="px-4 pb-3">
                    <h3 className="text-xs font-bold text-gray-700 mb-1">定版後還沒結帳（{data.unpaid.length} 位）</h3>
                    <div className="bg-white rounded-lg border border-amber-200 divide-y text-xs">
                        {data.unpaid.map((u) => (
                            <Link
                                key={`${u.boxCode}-${u.userId}`}
                                href={`/admin/bills/${encodeURIComponent(u.boxCode)}`}
                                className="flex items-center gap-2 px-3 py-1.5 hover:bg-amber-50"
                            >
                                <strong className="w-10 shrink-0 text-right text-red-600">{u.days} 天</strong>
                                <span className="flex-1 min-w-0 truncate">
                                    <strong>{u.userName}</strong>
                                    <span className="text-gray-500">
                                        {' '}
                                        {u.boxCode} {u.boxName}・{u.qty} 張{u.supplement ? '（剩卡待補結帳）' : ''}
                                    </span>
                                </span>
                                {u.pendingReturn && <span className="shrink-0 bg-amber-100 text-amber-800 px-1.5 rounded">退卡審核中</span>}
                            </Link>
                        ))}
                    </div>
                </div>
            )}

            {data.adjustments.length > 0 && (
                <div className="px-4 pb-3">
                    <h3 className="text-xs font-bold text-gray-700 mb-1">退款 / 補收還沒結清（{data.adjustments.length} 筆，在下方「未結清」處理）</h3>
                    <div className="bg-white rounded-lg border border-amber-200 divide-y text-xs">
                        {data.adjustments.map((a) => (
                            <div key={a.id} className="flex items-center gap-2 px-3 py-1.5">
                                <strong className="w-10 shrink-0 text-right text-red-600">{a.days} 天</strong>
                                <span className="flex-1 min-w-0 truncate">
                                    <strong>{a.userName}</strong>
                                    <span className="text-gray-500">
                                        {' '}
                                        {a.boxCode}・{a.reason}
                                    </span>
                                </span>
                                <span className={`shrink-0 font-bold ${a.amount < 0 ? 'text-emerald-700' : 'text-red-600'}`}>
                                    {a.amount < 0 ? `退 ${formatPrice(-a.amount)}` : `補收 ${formatPrice(a.amount)}`}
                                </span>
                            </div>
                        ))}
                    </div>
                </div>
            )}
        </section>
    )
}
