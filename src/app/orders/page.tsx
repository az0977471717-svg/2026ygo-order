'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { getBoxPhase, getBoxStatusBadge } from '@/lib/box/box-status'
import { loadMe, type Me } from '@/lib/core/me'
import { formatPrice } from '@/lib/order/bill'
import MemberNotice from '../member-notice'

// 我的訂單（購物車）：依卡盒列出我的訂單（含預購與加購），點進去查看與修改

async function loadOrders(): Promise<any[]> {
    try {
        const res = await fetch('/api/my/orders')
        const data = await res.json()
        return data.success ? data.orders : []
    } catch (e) {
        console.error(e)
        return []
    }
}

// 訂單目前的進度文字
function progressLabel(o: any) {
    if (o.checkedOutAt && o.supplementQty > 0) return { text: '剩卡待補結帳', className: 'bg-amber-100 text-amber-800' }
    if (o.checkedOutAt) return { text: '已結帳', className: 'bg-emerald-100 text-emerald-800' }
    if (o.box.allocatedAt) {
        if (o.allocatedQty === 0) return { text: '沒有配到卡', className: 'bg-gray-100 text-gray-500' }
        return o.box.pricesLockedAt
            ? { text: '待結帳', className: 'bg-amber-100 text-amber-800' }
            : { text: '等待定版', className: 'bg-gray-100 text-gray-600' }
    }
    const phase = getBoxPhase(o.box)
    if (phase === 'OPEN') return { text: '可修改', className: 'bg-blue-100 text-blue-700' }
    if (phase === 'ADDON') return { text: '可加購', className: 'bg-yellow-100 text-yellow-800' }
    return { text: '等待配卡', className: 'bg-gray-100 text-gray-600' }
}

const canEdit = (o: any) => {
    const phase = getBoxPhase(o.box)
    return phase === 'OPEN' || phase === 'ADDON'
}

export default function OrdersPage() {
    const [me, setMe] = useState<Me | null>(null)
    const [orders, setOrders] = useState<any[]>([])
    const [loading, setLoading] = useState(true)

    useEffect(() => {
        let ignore = false
        loadMe().then(async (user) => {
            const list = user ? await loadOrders() : []
            if (ignore) return
            setMe(user)
            setOrders(list)
            setLoading(false)
        })
        return () => {
            ignore = true
        }
    }, [])

    if (loading) return <div className="p-8 text-center text-gray-500">載入我的訂單中...</div>

    return (
        <main className="min-h-screen bg-gray-50 pb-12 text-gray-800">
            <header className="bg-emerald-600 text-white p-4 shadow-md sticky top-0 z-10 typing-static">
                <div>
                    <h1 className="text-lg font-bold scroll-line">🛒 我的訂單</h1>
                    <p className="text-xs text-emerald-100 scroll-line">依卡盒查看與修改我的預購與加購</p>
                </div>
                <div className="flex flex-wrap gap-2 mt-3">
                    <Link href="/" className="text-xs bg-emerald-700 px-3 py-1.5 rounded font-medium hover:bg-emerald-800">
                        ← 大廳
                    </Link>
                </div>
            </header>

            <div className="max-w-md mx-auto p-4 space-y-3">
                {!me ? (
                    <MemberNotice me={me} />
                ) : orders.length === 0 ? (
                    <div className="bg-white p-6 rounded-xl shadow-sm text-center space-y-3">
                        <p className="text-sm text-gray-500">目前沒有訂單。</p>
                        <Link href="/" className="text-sm text-emerald-700 underline">到大廳選擇卡盒 →</Link>
                    </div>
                ) : (
                    orders.map((o) => {
                        const status = getBoxStatusBadge(o.box)
                        const progress = progressLabel(o)
                        return (
                            <Link
                                key={o.box.code}
                                href={`/orders/${encodeURIComponent(o.box.code)}`}
                                className="block bg-white p-4 rounded-xl shadow-sm border border-gray-100 space-y-2 hover:border-emerald-300"
                            >
                                <div className="flex items-center justify-between gap-2">
                                    <span className={`${status.className} text-xs font-semibold px-2 py-0.5 rounded`}>{status.label}</span>
                                    <span className={`${progress.className} text-xs font-bold px-2 py-0.5 rounded`}>{progress.text}</span>
                                </div>
                                <div className="flex items-baseline justify-between gap-2">
                                    <div className="min-w-0">
                                        <h2 className="font-bold truncate">{o.box.name}</h2>
                                        <p className="text-xs text-gray-500">
                                            訂購 {o.orderedQty} 張
                                            {o.allocatedQty !== null && `・配到 ${o.allocatedQty} 張`}
                                            ・號碼牌 {o.ticketNos.map((n: number) => `#${n}`).join('、')}
                                        </p>
                                    </div>
                                    {o.total === 0 && o.unpricedQty > 0 ? (
                                        <span className="text-sm font-bold text-gray-400 shrink-0">尚未定價</span>
                                    ) : (
                                        <span className="text-lg font-black text-emerald-700 shrink-0">{formatPrice(o.total)}</span>
                                    )}
                                </div>
                                {(o.unpricedQty > 0 || o.pendingReturns > 0) && (
                                    <p className="text-[10px] text-amber-700">
                                        {o.unpricedQty > 0 && `${o.unpricedQty} 張尚未定價（未計入金額）`}
                                        {o.unpricedQty > 0 && o.pendingReturns > 0 && '・'}
                                        {o.pendingReturns > 0 && `${o.pendingReturns} 張退卡審核中`}
                                    </p>
                                )}
                                {(o.openRefund > 0 || o.openCharge > 0) && (
                                    <p className="text-[11px] font-bold">
                                        {o.openRefund > 0 && (
                                            <span className="text-emerald-700">💵 待退款 {formatPrice(o.openRefund)}</span>
                                        )}
                                        {o.openRefund > 0 && o.openCharge > 0 && '・'}
                                        {o.openCharge > 0 && <span className="text-red-600">待補繳 {formatPrice(o.openCharge)}</span>}
                                    </p>
                                )}
                                {/* 預購、截單後加購還能自己取消或加訂；之後只能查看、結帳、申請退卡 */}
                                <p className="text-xs text-emerald-700 text-right">
                                    {canEdit(o) ? '查看與修改 →' : '查看 →'}
                                </p>
                            </Link>
                        )
                    })
                )}
            </div>
        </main>
    )
}
