import { formatPrice } from '@/lib/order/bill'
import { isAddonTicket } from '@/lib/box/box-status'
import { priceInfo, type OrderBox, type OrderTicket, type SkuGroup } from '@/lib/order/my-order-rules'
import { PriceChangeNotes, QtyChangeNotes, type PriceChange, type QtyChange } from './change-notes'

// 明細與費用的一行（一張卡、同稀有度）：號碼牌、價格、說明，以及退卡 / 撤回
// - 群友看到的一律叫「退卡」，用小字區分：
//   · 立即生效（mode cancel）：截單前的卡、加購期間的加購卡，直接取消
//   · 需審核（mode return）：其餘情況送出退卡申請，管理員核准後生效
// - 一般模式：按「退卡」打開選張數面板（panel）
// - 多項申請退卡模式（multiQty 不是 null）：每一行直接選要退的張數
// 能取消 / 退卡的張數由上層依規則算好傳進來

export type Panel = { skuId: number; mode: 'cancel' | 'return'; qty: number }

export default function OrderLine({
    group: g,
    billed,
    box,
    checkedOut = false,
    qtyChanges,
    priceChanges,
    cancellable,
    returnable,
    pending,
    panel,
    multiQty,
    isArchived,
    busy,
    reasonOf,
    onOpenPanel,
    onPanelChange,
    onPanelSubmit,
    onWithdraw,
    onMultiQty,
}: {
    group: SkuGroup
    billed: OrderTicket[] // 計費的卡：公布前是全部，公布後是配到的
    box: OrderBox
    checkedOut?: boolean
    qtyChanges: QtyChange[]
    priceChanges: PriceChange[]
    cancellable: number
    returnable: number
    pending: number // 退卡審核中的張數
    panel: Panel | null // 這一行打開的選張數面板
    multiQty: number | null // 多項申請退卡模式時，這一行選的張數
    isArchived: boolean
    busy: boolean
    reasonOf: (mode: Panel['mode']) => string // 為什麼立即生效 / 需審核（lib/order/my-order-rules 的 returnReason）
    onOpenPanel: (mode: Panel['mode']) => void
    onPanelChange: (panel: Panel | null) => void
    onPanelSubmit: () => void
    onWithdraw: () => void
    onMultiQty: (qty: number) => void
}) {
    const p = priceInfo(billed)
    const max = panel ? (panel.mode === 'cancel' ? cancellable : returnable) : 0
    const inMulti = multiQty !== null

    // 號碼牌：同一個號碼牌多張顯示 ×張數；截單後買的（剩卡加購）黃色、預購藍色
    const chips = [...new Map(billed.map((t) => [t.ticketNo, t])).values()]
        .sort((a, b) => a.ticketNo - b.ticketNo)
        .map((t) => {
            const count = billed.filter((x) => x.ticketNo === t.ticketNo).length
            const addon = isAddonTicket(t, box)
            return (
                <span
                    key={t.ticketNo}
                    className={`px-1 rounded ${addon ? 'bg-yellow-100 text-yellow-800' : 'bg-blue-50 text-blue-700'}`}
                    title={addon ? '剩卡加購（截單後買的）' : '預購'}
                >
                    #{t.ticketNo}
                    {count > 1 && `×${count}`}
                </span>
            )
        })

    return (
        <div className="px-4 py-2.5 space-y-1.5">
            <div className="flex items-start gap-2">
                <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-1.5 min-w-0">
                        <span className="text-sm font-bold truncate">{g.name}</span>
                        <span className="shrink-0 text-xs font-normal bg-gray-100 px-1.5 py-0.5 rounded">{g.rarity}</span>
                        {checkedOut && billed.some((t) => t.unitPriceSnapshot === null) && (
                            <span className="shrink-0 text-[10px] font-bold bg-amber-100 text-amber-800 px-1.5 py-0.5 rounded">待補結帳</span>
                        )}
                    </div>
                    <div className="flex flex-wrap items-center gap-1 text-[11px] text-gray-500">
                        <span className="text-gray-400">{g.cardNumber}</span>
                        {chips}
                    </div>
                    <QtyChangeNotes changes={qtyChanges} />
                    {/* 還沒結帳的卡才顯示改價說明（已結帳的維持結帳時的價格） */}
                    {billed.some((t) => t.unitPriceSnapshot === null) && <PriceChangeNotes changes={priceChanges} />}
                </div>
                <div className="text-right shrink-0">
                    <div className="text-sm font-bold">
                        {p.unpriced === billed.length ? <span className="text-gray-400 font-normal">未定價</span> : formatPrice(p.subtotal)}
                    </div>
                    <div className="text-[11px] text-gray-500">
                        {p.unit === undefined ? `${billed.length} 張` : `${p.unit === null ? '未定價' : formatPrice(p.unit)} × ${billed.length}`}
                    </div>
                </div>
            </div>

            {/* 多項一次申請退卡：每一項選張數 */}
            {inMulti && returnable > 0 && (
                <div className="flex items-center justify-end gap-2 text-xs bg-red-50 rounded-lg p-2">
                    <span className="flex-1 text-red-700">退幾張（最多 {returnable} 張）</span>
                    <button
                        onClick={() => onMultiQty(Math.max(0, multiQty - 1))}
                        disabled={busy || !multiQty}
                        className="w-9 h-9 rounded-lg bg-white border font-bold text-base disabled:opacity-40"
                        aria-label={`減少 ${g.name} 退卡張數`}
                    >
                        −
                    </button>
                    <span className="w-6 text-center font-bold">{multiQty}</span>
                    <button
                        onClick={() => onMultiQty(Math.min(returnable, multiQty + 1))}
                        disabled={busy || multiQty >= returnable}
                        className="w-9 h-9 rounded-lg bg-white border font-bold text-base disabled:opacity-40"
                        aria-label={`增加 ${g.name} 退卡張數`}
                    >
                        +
                    </button>
                </div>
            )}

            {(cancellable > 0 || returnable > 0 || pending > 0) && !panel && !inMulti && (
                <div className="flex flex-wrap items-center justify-end gap-2 text-xs">
                    {pending > 0 && (
                        <span className="flex items-center gap-1.5">
                            <span className="text-amber-700 bg-amber-100 px-2 py-1 rounded">退卡審核中 {pending} 張</span>
                            {!isArchived && (
                                <button onClick={onWithdraw} disabled={busy} className="min-h-9 px-2.5 py-1.5 underline text-gray-600 font-bold">
                                    撤回
                                </button>
                            )}
                        </span>
                    )}
                    {cancellable > 0 && (
                        <button
                            onClick={() => onOpenPanel('cancel')}
                            disabled={busy}
                            className="min-h-9 text-red-600 border border-red-200 bg-white px-3 py-1.5 rounded-lg font-bold"
                        >
                            退卡<span className="ml-1 text-[10px] font-normal text-gray-500">立即生效</span>
                        </button>
                    )}
                    {returnable > 0 && (
                        <button
                            onClick={() => onOpenPanel('return')}
                            disabled={busy}
                            className="min-h-9 text-red-600 border border-red-200 bg-white px-3 py-1.5 rounded-lg font-bold"
                        >
                            退卡<span className="ml-1 text-[10px] font-normal text-gray-500">需審核</span>
                        </button>
                    )}
                </div>
            )}

            {/* 選張數：退卡（立即生效 / 需審核），上下兩排排版避免 375px 擠壓 */}
            {panel && (
                <div className="text-xs bg-red-50 rounded-lg p-2.5 space-y-2">
                    <p className="text-[11px] text-gray-600">{reasonOf(panel.mode)}</p>
                    <p className="font-bold text-red-700">
                        退卡・{panel.mode === 'cancel' ? '立即生效' : '需店長審核'}（最多 {max} 張）
                    </p>
                    <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5">
                            <button
                                onClick={() => onPanelChange({ ...panel, qty: Math.max(1, panel.qty - 1) })}
                                disabled={busy || panel.qty <= 1}
                                className="w-9 h-9 rounded-lg bg-white border font-bold text-base disabled:opacity-40"
                                aria-label="減少張數"
                            >
                                −
                            </button>
                            <span className="w-7 text-center font-bold text-sm">{panel.qty}</span>
                            <button
                                onClick={() => onPanelChange({ ...panel, qty: Math.min(max, panel.qty + 1) })}
                                disabled={busy || panel.qty >= max}
                                className="w-9 h-9 rounded-lg bg-white border font-bold text-base disabled:opacity-40"
                                aria-label="增加張數"
                            >
                                +
                            </button>
                        </div>
                        <div className="flex items-center gap-2">
                            <button
                                onClick={() => onPanelChange(null)}
                                disabled={busy}
                                className="min-h-9 px-3 py-1.5 rounded-lg border border-gray-300 bg-white text-gray-600 font-bold"
                            >
                                關閉
                            </button>
                            <button
                                onClick={onPanelSubmit}
                                disabled={busy || max === 0}
                                className="min-h-9 bg-red-600 text-white px-3.5 py-1.5 rounded-lg font-bold disabled:opacity-50"
                            >
                                {busy ? '處理中...' : '確定'}
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    )
}
