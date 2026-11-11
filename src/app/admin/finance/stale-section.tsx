'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'

// 財務頁「待處理」分頁最上面：定版超過 7 天還沒結帳的群友（包含結帳後買的剩卡還沒補結帳），依天數由多到少
// 資料：/api/admin/overdue（規則見 lib/order/overdue-rules）；超過 7 天的退款 / 補收直接在下方「未結清」標天數，不在這裡重複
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

export default function StaleSection() {
    const [unpaid, setUnpaid] = useState<Unpaid[] | null>(null)

    useEffect(() => {
        let ignore = false
        fetch('/api/admin/overdue')
            .then((r) => r.json())
            .then((d) => {
                if (!ignore && d.success) setUnpaid(d.unpaid)
            })
            .catch((e) => console.error(e))
        return () => {
            ignore = true
        }
    }, [])

    useEffect(() => {
        // 從後台首頁的提醒點進來（/admin/finance#stale）：載入後捲到這裡
        if (unpaid && window.location.hash === '#stale') document.getElementById('stale')?.scrollIntoView({ block: 'start' })
    }, [unpaid])

    if (!unpaid || unpaid.length === 0) return null

    return (
        <section id="stale" className="bg-amber-50 rounded-xl border border-amber-300 scroll-mt-28">
            <h2 className="px-4 pt-3 pb-1 font-bold text-sm text-amber-900">⏰ 定版後超過 7 天還沒結帳（{unpaid.length} 位）</h2>
            <p className="px-4 pb-2 text-[11px] text-amber-800">只是提醒；系統只知道群友有沒有按「結帳」，有沒有付錢請自行確認。</p>
            <div className="mx-4 mb-3 bg-white rounded-lg border border-amber-200 divide-y text-xs">
                {unpaid.map((u) => (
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
        </section>
    )
}
