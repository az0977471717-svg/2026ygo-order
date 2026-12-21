import { formatPrice } from '@/lib/order/bill'

// 結帳後的退款 / 補繳；實付 = 結帳金額 + 調整（退款為負）
// 退款：等管理員退款，收到後玩家按「已收到」；補繳：付款後由管理員確認

export type Adjustment = { id: number; amount: number; reason: string; status: string; createdAt: string; closeNote: string | null }
// paidConfirmedAt：店長確認收到結帳金額的時間（null = 待店長確認）
export type Checkout = { checkedOutAt: string; checkoutTotal: number | null; paidConfirmedAt: string | null } | null

export default function AdjustmentsSection({
    adjustments,
    checkout,
    busy = false,
    onConfirmRefund,
}: {
    adjustments: Adjustment[]
    checkout: Checkout
    busy?: boolean
    onConfirmRefund: (a: Adjustment) => void
}) {
    if (adjustments.length === 0) return null
    const openCount = adjustments.filter((a) => a.status === 'OPEN').length
    const adjustmentTotal = adjustments.reduce((sum, a) => sum + a.amount, 0)

    return (
        <section className="bg-white rounded-xl shadow-sm border border-gray-100">
            <div className="flex items-baseline justify-between px-4 pt-4 pb-2">
                <h3 className="font-bold text-gray-700">💵 退款與補繳</h3>
                {openCount > 0 && <span className="text-xs font-bold text-amber-700">{openCount} 筆待處理</span>}
            </div>
            <div className="divide-y divide-gray-100 text-xs">
                {adjustments.map((a) => {
                    const refund = a.amount < 0
                    return (
                        <div key={a.id} className="px-4 py-2 space-y-1">
                            <div className="flex items-start gap-2">
                                <span
                                    className={`shrink-0 px-1.5 rounded font-bold ${refund ? 'bg-emerald-100 text-emerald-800' : 'bg-red-100 text-red-700'}`}
                                >
                                    {refund ? '退款' : '補繳'}
                                </span>
                                <span className="flex-1 min-w-0 text-gray-600">{a.reason}</span>
                                <span className={`shrink-0 font-bold ${refund ? 'text-emerald-700' : 'text-red-600'}`}>
                                    {refund ? '−' : '+'}
                                    {formatPrice(Math.abs(a.amount))}
                                </span>
                            </div>
                            <div className="flex items-center justify-end gap-2 text-[11px]">
                                {a.status === 'CLOSED' ? (
                                    <span className="text-gray-400">✅ 已結清{a.closeNote ? `（${a.closeNote}）` : ''}</span>
                                ) : refund ? (
                                    <>
                                        <span className="text-amber-700">等待店長退款</span>
                                        <button
                                            onClick={() => onConfirmRefund(a)}
                                            disabled={busy}
                                            className="min-h-9 bg-emerald-600 text-white px-3 py-1.5 rounded-lg font-bold disabled:opacity-40"
                                        >
                                            已收到
                                        </button>
                                    </>
                                ) : (
                                    <span className="text-amber-700">待補繳，付款後由店長確認</span>
                                )}
                            </div>
                        </div>
                    )
                })}
            </div>
            {checkout?.checkoutTotal != null && (
                <div className="border-t px-4 py-2 text-xs text-gray-600 flex justify-between">
                    <span>
                        結帳 {formatPrice(checkout.checkoutTotal)} {adjustmentTotal < 0 ? '−' : '+'} 調整 {formatPrice(Math.abs(adjustmentTotal))}
                    </span>
                    <strong>全部結清後實付 {formatPrice(checkout.checkoutTotal + adjustmentTotal)}</strong>
                </div>
            )}
        </section>
    )
}
