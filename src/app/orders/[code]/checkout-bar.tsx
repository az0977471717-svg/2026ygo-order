import { formatPrice, type Bill } from '@/lib/order/bill'

// 我的訂單頁底部固定列（兩種擇一顯示）：
// - CheckoutBar：應付金額與結帳，隨時看得到；結帳後又買剩卡時改成「確認補結帳」，只顯示這次要付的剩卡金額
// - MultiReturnBar：多項一次申請退卡時，已選張數與送出

export function CheckoutBar({
    bill,
    payBill,
    supplement,
    checkedOut,
    isPublished,
    isLocked,
    showCheckout,
    canCheckout,
    checkoutBlocker,
    checkingOut,
    onCheckout,
}: {
    bill: Bill // 全部計費的卡
    payBill: Bill // 這次要結帳的卡
    supplement: boolean
    checkedOut: boolean
    isPublished: boolean
    isLocked: boolean
    showCheckout: boolean
    canCheckout: boolean
    checkoutBlocker: string
    checkingOut: boolean
    onCheckout: () => void
}) {
    const shown = supplement ? payBill : bill
    return (
        <div className="fixed bottom-0 inset-x-0 z-20 bg-white border-t border-gray-200 shadow-lg px-3 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] typing-hidden">
            <div className="max-w-md mx-auto flex items-center gap-3">
                <div className="flex-1 min-w-0">
                    <div className="text-[11px] text-gray-600">
                        {supplement
                            ? `現貨待補結帳・${payBill.totalQty} 張`
                            : `${checkedOut ? '已結帳' : isPublished && isLocked ? '應付金額' : '預估金額'}・${bill.totalQty} 張`}
                        {shown.unpricedQty > 0 && `（${shown.unpricedQty} 張未定價）`}
                        {showCheckout && <span className="text-emerald-700 font-bold">・不會線上扣款</span>}
                    </div>
                    <div className="text-xl font-black text-emerald-700">{formatPrice(shown.total)}</div>
                </div>
                {showCheckout && (
                    <button
                        onClick={onCheckout}
                        disabled={!canCheckout || checkingOut}
                        title={checkoutBlocker || undefined}
                        className="shrink-0 bg-emerald-700 text-white px-4 py-2.5 rounded-xl font-bold text-sm hover:bg-emerald-800 disabled:opacity-40"
                    >
                        {checkingOut ? '確認中...' : supplement ? '確認補結帳金額' : '確認金額結帳'}
                    </button>
                )}
            </div>
            {showCheckout && checkoutBlocker && <p className="max-w-md mx-auto text-[10px] text-amber-700 mt-1">{checkoutBlocker}</p>}
        </div>
    )
}

export function MultiReturnBar({
    qty,
    items,
    busy,
    onCancel,
    onSubmit,
}: {
    qty: number
    items: number
    busy: boolean
    onCancel: () => void
    onSubmit: () => void
}) {
    return (
        <div className="fixed bottom-0 inset-x-0 z-20 bg-white border-t shadow-lg px-3 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] typing-hidden">
            <div className="max-w-md mx-auto flex items-center gap-3">
                <span className="flex-1 text-sm text-gray-600">
                    已選 {qty} 張{items > 0 && `（${items} 項）`}
                </span>
                <button onClick={onCancel} disabled={busy} className="text-xs text-gray-500 underline">
                    取消
                </button>
                <button
                    onClick={onSubmit}
                    disabled={busy || qty === 0}
                    className="bg-red-600 text-white px-5 py-2.5 rounded-lg font-bold text-sm disabled:opacity-40"
                >
                    {busy ? '送出中...' : '申請退卡'}
                </button>
            </div>
        </div>
    )
}
