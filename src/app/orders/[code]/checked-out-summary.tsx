import { formatPrice } from '@/lib/order/bill'
import { checkedOutSummary } from '@/lib/order/checked-out-summary'
import type { Adjustment } from './adjustments-section'

// 已結帳、沒有剩卡待補結帳時：底部不放固定列（沒有按鈕可按），改在頁面裡放這個小結
// 目前合計只算已結清的退款 / 補繳；還沒結清的用灰字另列（規則在 lib/order/checked-out-summary）
export default function CheckedOutSummary({ checkoutTotal, adjustments }: { checkoutTotal: number; adjustments: Adjustment[] }) {
    const s = checkedOutSummary(checkoutTotal, adjustments)
    const hasAdjust = s.closedRefund !== 0 || s.closedCharge !== 0 || s.openRefund !== 0 || s.openCharge !== 0
    return (
        <section className="bg-white rounded-xl shadow-sm border border-gray-100 px-4 py-3 text-sm space-y-1">
            <h3 className="font-bold text-gray-700">✅ 已結帳</h3>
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
