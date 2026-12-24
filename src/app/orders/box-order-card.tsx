'use client'

import { useState } from 'react'
import Link from 'next/link'
import { CodeTag } from '@/app/_components/code-tag'
import { ask, notify } from '@/app/_components/dialog'
import { BOX_PHASE_LABELS } from '@/lib/box-preorder/box-preorder-rules'
import type { MyBoxOrderRow } from '@/lib/box-preorder/player-view'

// 我的訂單的整盒預購一盒：喊幾盒、配到幾盒、我的每盒價與金額；公布到貨後直接在這裡結帳
// 系統是記帳本：結帳是確認金額，付款後由店長確認收款

const money = (n: number) => `$${n.toLocaleString('zh-TW')}`

function statusOf(o: MyBoxOrderRow): { text: string; className: string } {
    if (o.needsCheckout) return { text: '去結帳', className: 'bg-amber-100 text-amber-800' }
    if (o.openRefund > 0) return { text: `待退款 ${money(o.openRefund)}`, className: 'bg-emerald-50 text-emerald-700' }
    if (o.openCharge > 0) return { text: `待補繳 ${money(o.openCharge)}`, className: 'bg-red-50 text-red-700' }
    if (o.checkedOutAt && !o.paidConfirmedAt) return { text: '已結帳・待店長確認收款', className: 'bg-gray-100 text-gray-600' }
    if (o.checkedOutAt && !o.deliveredAt) return { text: '已收款・等交盒', className: 'bg-gray-100 text-gray-600' }
    if (o.checkedOutAt) return { text: '已完成', className: 'bg-gray-100 text-gray-600' }
    if (o.phase === 'OPEN') return { text: '喊單中・叫貨前可修改', className: 'bg-emerald-50 text-emerald-700' }
    return { text: BOX_PHASE_LABELS[o.phase], className: 'bg-gray-100 text-gray-600' }
}

export default function BoxOrderCard({ o, onChanged }: { o: MyBoxOrderRow; onChanged: () => void }) {
    const [busy, setBusy] = useState(false)
    const st = statusOf(o)
    const published = o.phase === 'PUBLISHED' || (o.phase === 'ARCHIVED' && o.allocated > 0)

    const checkout = async () => {
        if (
            !(await ask(
                `這只是跟店長確認金額，不會透過 LINE Pay 或任何方式線上扣款；付款後由店長確認收款。\n\n「${o.name}」整盒預購：${o.allocated} 盒 × ${money(o.unitPrice)} = ${money(o.total)}，確定嗎？`,
                { title: '確認金額結帳', confirmText: '確認金額結帳' }
            ))
        )
            return
        setBusy(true)
        try {
            const d = await (
                await fetch(`/api/box/${encodeURIComponent(o.code)}/box-preorder/checkout`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ expectedTotal: o.total }),
                })
            ).json()
            void notify(d.success ? d.message : d.error, { title: d.success ? '結帳完成' : '結帳失敗' })
            onChanged()
        } catch (e) {
            console.error(e)
            void notify('沒收到伺服器回應，請重新整理確認結果', { title: '結帳失敗' })
        } finally {
            setBusy(false)
        }
    }

    return (
        <div className="bg-white p-4 rounded-2xl shadow-sm border border-gray-200 space-y-2">
            <div className="flex items-center justify-between gap-2">
                <span className={`${st.className} text-[11px] font-bold px-2 py-0.5 rounded-md`}>{st.text}</span>
                <CodeTag code={o.code} className="text-gray-600" />
            </div>
            <div className="flex items-end justify-between gap-3">
                <div className="min-w-0">
                    <h3 className="font-bold truncate">
                        {o.name}
                        <span className="ml-1.5 text-xs font-bold text-amber-700">整盒預購</span>
                    </h3>
                    <p className="text-xs text-gray-600 mt-0.5">
                        {published ? `配到 ${o.allocated} / ${o.qty} 盒` : `喊 ${o.qty} 盒`}
                        {o.ticketNos.length > 0 && `・${o.ticketNos.map((n) => `#${n}`).join('、')}`}
                    </p>
                    {published && o.qty > o.allocated && <p className="text-xs text-gray-600">另 {o.qty - o.allocated} 盒這次沒到貨（不計費）</p>}
                    <p className="text-xs text-gray-600">每盒 {money(o.unitPrice)}{!published && '（最終價依實到盒數，公布時確定）'}</p>
                </div>
                <span className="text-lg font-black shrink-0">{money(o.total)}</span>
            </div>
            {o.needsCheckout ? (
                <div className="space-y-1">
                    <button disabled={busy} onClick={() => void checkout()} className="w-full py-2.5 rounded-xl font-bold text-sm bg-emerald-700 hover:bg-emerald-800 text-white disabled:opacity-40">
                        確認金額結帳 {money(o.total)}
                    </button>
                    <p className="text-[11px] text-gray-500 text-center">不會線上扣款・確認後再跟店長付款</p>
                </div>
            ) : (
                o.phase === 'OPEN' && (
                    <Link href={`/box/${encodeURIComponent(o.code)}#box`} className="block text-center py-2 rounded-xl font-bold text-sm border-2 border-emerald-700 text-emerald-700">
                        修改盒數
                    </Link>
                )
            )}
        </div>
    )
}
