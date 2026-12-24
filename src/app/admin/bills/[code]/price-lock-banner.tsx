// 價格定版狀態：定版後玩家才能結帳；還沒有人結帳時可以解除定版
// 定版條件：已截單（lib/box/price-lock-rules）、沒有未儲存的修改、有人訂購的品項都已定價
// readOnly：助手只看定版狀態，不顯示定版 / 解除定版按鈕（只有管理員能做）

export default function PriceLockBanner({
    lockedAt,
    checkedOutCount,
    dirty,
    unpricedDemandRows,
    unpricedLeftovers = 0,
    lockDenial,
    unlockDenial = null,
    busy,
    readOnly = false,
    onLock,
}: {
    lockedAt: string | null
    checkedOutCount: number
    dirty: boolean
    unpricedDemandRows: number
    unpricedLeftovers?: number // 有庫存但還沒定價的品項數：群友在現貨加購買不到
    lockDenial: string | null // 不能定版的原因（例如還沒截單）
    unlockDenial?: string | null // 不能解除定版的原因（例如已封存）
    busy: boolean
    readOnly?: boolean
    onLock: (lock: boolean) => void
}) {
    if (lockedAt) {
        return (
            <div className="bg-emerald-50 border border-emerald-300 rounded-xl p-3 flex items-center justify-between gap-2 text-sm">
                <span className="text-emerald-800">
                    🔒 已於 {new Date(lockedAt).toLocaleString()} 定版
                    <span className="block text-[11px] text-emerald-700">
                        群友可以結帳；要改價請按各品項的「改價」並填寫原因。還沒定價的品項（例如庫存）可以直接填價格儲存。
                    </span>
                    {unpricedLeftovers > 0 && (
                        <span className="block mt-1 text-xs font-bold text-amber-700">
                            ⚠️ 還有 {unpricedLeftovers} 項庫存沒定價，群友在現貨加購買不到（在下方「無人訂購的品項」或批量定價「只填未定價」補上）
                        </span>
                    )}
                </span>
                {readOnly ? null : unlockDenial ? (
                    <span className="shrink-0 text-[11px] text-gray-500">{unlockDenial}</span>
                ) : checkedOutCount === 0 ? (
                    <button onClick={() => onLock(false)} disabled={busy} className="shrink-0 text-xs underline text-emerald-800">
                        解除定版
                    </button>
                ) : (
                    <span className="shrink-0 text-[11px] text-gray-500">已有人結帳，不能解除</span>
                )}
            </div>
        )
    }

    return (
        <div className="bg-white border border-slate-200 rounded-xl p-3 space-y-2">
            <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-bold text-slate-700">🔓 尚未開放結帳</span>
                {!readOnly && (
                <button
                    onClick={() => onLock(true)}
                    disabled={busy || dirty || unpricedDemandRows > 0 || !!lockDenial}
                    className="shrink-0 bg-emerald-600 hover:bg-emerald-700 text-white px-4 py-1.5 rounded-lg font-bold text-sm disabled:opacity-40"
                >
                    🔒 定版並開放結帳
                </button>
                )}
            </div>
            <p className="text-[11px] text-gray-500">
                {readOnly
                    ? '價格由管理員設定與定版；定版後群友才能結帳。'
                    : lockDenial
                    ? `${lockDenial}。價格可以先填好儲存。`
                    : dirty
                    ? '有修改還沒儲存，請先儲存價格再定版。'
                    : unpricedDemandRows > 0
                      ? `還有 ${unpricedDemandRows} 個有人訂購的品項沒有定價，全部定價後才能定版。`
                      : '群友目前看到的是預估價格；定版後群友才能結帳。'}
            </p>
        </div>
    )
}
