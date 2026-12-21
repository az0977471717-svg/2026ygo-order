import { formatPrice } from '@/lib/order/bill'
import { checkedOutSummary } from '@/lib/order/checked-out-summary'
import type { Adjustment } from './adjustments-section'

// 已結帳、沒有剩卡待補結帳時：底部不放固定列（沒有按鈕可按），改在頁面裡放這個小結
// 目前合計只算已結清的退款 / 補繳；還沒結清的用灰字另列（規則在 lib/order/checked-out-summary）
// paidConfirmedAt：店長確認收到結帳金額的時間；還沒確認時顯示「待店長確認」
export default function CheckedOutSummary({
    checkoutTotal,
    paidConfirmedAt,
    adjustments,
}: {
    checkoutTotal: number
    paidConfirmedAt: string | null
    adjustments: Adjustment[]
}) {
    const s = checkedOutSummary(checkoutTotal, adjustments)
    const hasAdjust = s.closedRefund !== 0 || s.closedCharge !== 0 || s.openRefund !== 0 || s.openCharge !== 0
    return (
        <section className="bg-white rounded-xl shadow-sm border border-gray-100 px-4 py-3 text-sm space-y-1">
            <h3 className="font-bold text-gray-700 flex items-center justify-between gap-2">
                <span>✅ 已結帳</span>
                {paidConfirmedAt ? (
                    <span className="text-xs font-bold text-emerald-700">店長已確認收款（{new Date(paidConfirmedAt).toLocaleDateString()}）</span>
                ) : (
                    <span className="text-xs font-normal text-sky-700">待店長確認</span>
                )}
            </h3>
            <div className="flex justify-between text-gray-600">
                <span>結帳時金額</span>
                <span>{formatPrice(s.checkoutTotal)}</span>
            </div>
            {s.closedRefund !== 0 && (
                <div className="flex justify-between text-gray-600">
                    <span>之後退款（已結清）</span>
                    <span>−{formatPrice(-s.closedRefund)}</span>
                </div>
            )}
            {s.closedCharge !== 0 && (
                <div className="flex justify-between text-gray-600">
                    <span>之後補繳（已結清）</span>
                    <span>+{formatPrice(s.closedCharge)}</span>
                </div>
            )}
            {s.openRefund !== 0 && (
                <div className="flex justify-between text-xs text-gray-400">
                    <span>還有退款待結清</span>
                    <span>−{formatPrice(-s.openRefund)}</span>
                </div>
            )}
            {s.openCharge !== 0 && (
                <div className="flex justify-between text-xs text-gray-400">
                    <span>還有補繳待結清</span>
                    <span>+{formatPrice(s.openCharge)}</span>
                </div>
            )}
            {hasAdjust && (
                <div className="flex justify-between border-t border-gray-100 pt-1.5 font-bold">
                    <span>目前合計</span>
                    <span className="text-emerald-700">{formatPrice(s.current)}</span>
                </div>
            )}
        </section>
    )
}
