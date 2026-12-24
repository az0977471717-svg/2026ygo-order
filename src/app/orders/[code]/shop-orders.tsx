'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { cardName } from '@/lib/box/display-name'
import { formatPrice } from '@/lib/order/bill'
import { ask, notify } from '../../_components/dialog'
import { useRefreshOnReturn } from '@/app/_components/use-refresh-on-return'

// 我的訂單（單一卡盒）的「🛍️ 現貨訂單」：群內現貨一張訂單一塊，各自結帳（/api/my/orders/[code]/shop）
// - 還沒結帳：可以按結帳（金額是下單時的價格）；之後再買現貨會加在這張，結帳後再買會開下一張
// - 已結帳：等店長確認收款、交卡；三件事都做完收成「已完成」一行
// - 買了不能自己退（價格已定、無反悔期），有問題找店長
// 沒有群內現貨訂單、群內現貨也沒開時整塊不顯示

type ShopLine = { skuId: number; cardNumber: string; name: string; nameZh: string | null; rarity: string; price: number; qty: number }
type ShopOrder = {
    id: number
    round: number
    placedAt: string | null
    checkedOutAt: string | null
    checkoutTotal: number | null
    paidConfirmedAt: string | null
    deliveredAt: string | null
    adjustments: { id: number; amount: number; reason: string; status: string }[]
    items: ShopLine[]
    qty: number
    total: number
}

const fmtDate = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('zh-TW', { month: 'numeric', day: 'numeric' }) : '')
const done = (o: ShopOrder) => !!o.checkedOutAt && !!o.paidConfirmedAt && !!o.deliveredAt && !o.adjustments.some((a) => a.status === 'OPEN')

async function loadShopOrders(code: string): Promise<{ shopOpen: boolean; orders: ShopOrder[] } | null> {
    try {
        const data = await (await fetch(`/api/my/orders/${encodeURIComponent(code)}/shop`)).json()
        return data.success ? { shopOpen: data.shopOpen, orders: data.orders } : null
    } catch (e) {
        console.error(e)
        return null
    }
}

export default function ShopOrders({ code, approved }: { code: string; approved: boolean }) {
    const [data, setData] = useState<{ shopOpen: boolean; orders: ShopOrder[] } | null>(null)
    const [busy, setBusy] = useState(false)
    const [showDone, setShowDone] = useState(false)
    const reload = useCallback(() => loadShopOrders(code).then((d) => d && setData(d)), [code])

    useEffect(() => {
        let alive = true
        loadShopOrders(code).then((d) => {
            if (alive && d) setData(d)
        })
        return () => {
            alive = false
        }
    }, [code])
    useRefreshOnReturn(() => void reload())

    if (!data || (data.orders.length === 0 && !data.shopOpen)) return null

    const checkout = async (o: ShopOrder) => {
        if (busy) return
        const ok = await ask(
            `這只是跟店長確認金額，不會透過 LINE Pay 或任何方式線上扣款；付款後由店長確認收款。\n\n現貨第 ${o.round} 張訂單：${o.qty} 張，合計 ${formatPrice(o.total)}。\n確認後金額就固定了，之後再買現貨會開新的一張訂單。確定嗎？`,
            { title: '確認金額結帳', confirmText: '確認金額結帳' }
        )
        if (!ok) return
        setBusy(true)
        try {
            const res = await fetch(`/api/box/${encodeURIComponent(code)}/shop-checkout`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ orderId: o.id, expectedTotal: o.total }),
            })
            const r = await res.json()
            await reload()
            await notify(r.success ? r.message : `結帳失敗: ${r.error}`, { title: r.success ? '結帳完成' : '操作失敗' })
        } catch (e) {
            console.error(e)
            await notify('網路不穩，請重新整理後確認有沒有結帳成功。', { title: '操作失敗' })
        } finally {
            setBusy(false)
        }
    }

    const active = data.orders.filter((o) => !done(o))
    const finished = data.orders.filter(done)

    return (
        <section className="space-y-3">
            <div className="flex items-center justify-between gap-2 px-1">
                <h3 className="font-bold text-gray-700">🛍️ 現貨訂單</h3>
                {approved && data.shopOpen && (
                    <Link href={`/box/${encodeURIComponent(code)}`} className="text-xs text-emerald-700 underline">
                        ＋ 前往買現貨
                    </Link>
                )}
            </div>
            {data.orders.length === 0 && <p className="text-xs text-gray-500 px-1">這盒還沒買過現貨。</p>}
            {active.map((o) => (
                <div key={o.id} className="bg-white rounded-xl shadow-sm border border-gray-200">
                    <div className="flex items-center justify-between gap-2 px-4 pt-3 pb-2">
                        <span className="font-bold text-gray-800 text-sm">
                            現貨 #{o.round}
                            <span className="ml-1.5 text-xs font-normal text-gray-500">{fmtDate(o.placedAt)} 下單</span>
                        </span>
                        {o.checkedOutAt ? (
                            <span
                                className={`text-xs font-bold px-2 py-0.5 rounded ${o.paidConfirmedAt ? 'bg-emerald-100 text-emerald-800' : 'bg-sky-100 text-sky-800'}`}
                            >
                                {o.paidConfirmedAt ? '✅ 店長已確認收款' : '已結帳・待店長確認'}
                                {o.deliveredAt ? '・已交卡' : ''}
                            </span>
                        ) : (
                            <span className="text-xs font-bold px-2 py-0.5 rounded bg-orange-100 text-orange-800">待結帳</span>
                        )}
                    </div>
                    <ul className="divide-y divide-gray-100 text-sm">
                        {o.items.map((i) => (
                            <li key={`${i.skuId}:${i.price}`} className="flex items-center justify-between gap-2 px-4 py-2">
                                <span className="min-w-0">
                                    <span className="block truncate">{cardName(i)}</span>
                                    <span className="text-xs text-gray-500">
                                        {i.cardNumber}・{i.rarity}
                                    </span>
                                </span>
                                <span className="shrink-0 text-right text-xs text-gray-600">
                                    {formatPrice(i.price)} × {i.qty}
                                    <span className="block font-bold text-gray-800 text-sm">{formatPrice(i.price * i.qty)}</span>
                                </span>
                            </li>
                        ))}
                    </ul>
                    {o.adjustments.length > 0 && (
                        <ul className="border-t px-4 py-2 text-xs text-gray-600 space-y-0.5">
                            {o.adjustments.map((a) => (
                                <li key={a.id}>
                                    {a.amount < 0 ? '退款' : '補收'} {formatPrice(Math.abs(a.amount))}・{a.reason}
                                    {a.status === 'OPEN' ? '（未結清）' : ''}
                                </li>
                            ))}
                        </ul>
                    )}
                    <div className="border-t border-gray-200 px-4 py-3 flex items-center justify-between gap-2">
                        <div className="text-sm text-gray-600">
                            合計 {o.qty} 張 <strong className="text-lg text-emerald-700">{formatPrice(o.checkoutTotal ?? o.total)}</strong>
                            {!o.checkedOutAt && o.qty > 0 && approved && <span className="block text-[11px] text-gray-500">不會線上扣款</span>}
                        </div>
                        {!o.checkedOutAt && o.qty > 0 && approved && (
                            <button
                                type="button"
                                onClick={() => void checkout(o)}
                                disabled={busy}
                                className="shrink-0 bg-emerald-700 hover:bg-emerald-800 text-white text-sm font-bold px-4 py-2 rounded-xl disabled:opacity-50"
                            >
                                {busy ? '處理中…' : '確認金額結帳'}
                            </button>
                        )}
                    </div>
                    {!o.checkedOutAt && (
                        <p className="px-4 pb-3 text-[11px] text-gray-500">
                            金額是下單時的價格。現貨買了不能自己退卡（無反悔期），有問題請聯絡店長；結帳前再買的現貨會加在這張。
                        </p>
                    )}
                </div>
            ))}
            {finished.length > 0 && (
                <div className="bg-white rounded-xl shadow-sm px-4">
                    <button
                        type="button"
                        onClick={() => setShowDone((v) => !v)}
                        aria-expanded={showDone}
                        className="w-full flex items-center justify-between gap-2 py-3 text-sm text-gray-600"
                    >
                        <span>已完成 {finished.length} 張（已結帳、已確認收款、已交卡）</span>
                        <span className="text-xs shrink-0">{showDone ? '收起 ▲' : '展開 ▼'}</span>
                    </button>
                    {showDone &&
                        finished.map((o) => (
                            <div key={o.id} className="flex items-center justify-between gap-2 py-2.5 border-t border-gray-100 text-sm">
                                <span>
                                    現貨 #{o.round}
                                    <span className="ml-1.5 text-xs text-gray-500">
                                        {fmtDate(o.placedAt)}・{o.qty} 張
                                    </span>
                                </span>
                                <span className="font-bold">{formatPrice(o.checkoutTotal ?? o.total)}</span>
                            </div>
                        ))}
                </div>
            )}
        </section>
    )
}
