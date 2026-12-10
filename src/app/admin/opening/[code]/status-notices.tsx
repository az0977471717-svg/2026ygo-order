import Link from 'next/link'

// 開盒配卡頁上方依卡盒狀態的提醒（擇一或多個）：
// - 準備中（不開團、只上露天）：填好開出張數後前往露天
// - 未截單：需求還會變，截單後才能公布配卡
// - 已截單、還沒公布：訂單固定（群友不能下單、取消或申請退卡）
// - 已公布：只調剩卡按「儲存張數」即可；前往分卡清單

export default function StatusNotices({
    code,
    closeAt,
    allocatedAt,
    isDraft,
    isClosed,
    saving,
    onGoRuten,
}: {
    code: string
    closeAt: string | null
    allocatedAt: string | null
    isDraft: boolean
    isClosed: boolean
    saving: boolean
    onGoRuten: () => void
}) {
    return (
        <>
            {isDraft && (
                <div className="bg-sky-50 border border-sky-200 text-sky-900 text-sm p-3 rounded-lg space-y-2">
                    <p>
                        這盒<strong>還沒公開給群友</strong>（準備中）。只上露天、不開團的話，在下方填好開出張數後按「儲存張數」，
                        再到露天批量上架導出，數量 = 開出張數。
                    </p>
                    <p className="text-xs">要開團的話請先到預購設定「公開給玩家」；準備中的卡盒不能公布配卡（公布後卡盒會出現在大廳）。</p>
                    <button
                        onClick={onGoRuten}
                        disabled={saving}
                        className="block w-full text-center bg-sky-600 text-white py-2 rounded-lg font-bold disabled:opacity-50"
                    >
                        🛒 前往露天批量上架 →
                    </button>
                </div>
            )}
            {!isDraft && !isClosed && (
                <div className="bg-amber-50 border border-amber-200 text-amber-800 text-sm p-3 rounded-lg">
                    尚未截單{closeAt && `（${new Date(closeAt).toLocaleString()}）`}，需求張數可能還會變動，截單後才能公布配卡。
                </div>
            )}
            {!isDraft && isClosed && !allocatedAt && (
                <div className="bg-slate-50 border border-slate-300 text-slate-700 text-sm p-3 rounded-lg">
                    <strong>🔒 已截單，訂單不會再變動</strong>
                    <br />
                    群友現在不能下單、取消或申請退卡，照畫面分卡就好。公布配卡後才開放剩卡加購與退卡申請。
                </div>
            )}
            {allocatedAt && (
                <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 text-sm p-3 rounded-lg space-y-2">
                    <p>已於 {new Date(allocatedAt).toLocaleString()} 公布配卡結果。</p>
                    <p className="text-xs">
                        只調整剩卡張數（例如剩卡從其他管道賣出）按「儲存張數」即可；要重新分配配到的卡才需要「重新公布」。
                        調低開出張數時必須填寫原因，這張卡有沒配到的群友會在「我的訂單」看到。
                    </p>
                    <Link href={`/admin/orders/${encodeURIComponent(code)}`} className="block text-center bg-emerald-600 text-white py-2 rounded-lg font-bold">
                        📋 前往分卡清單 →
                    </Link>
                </div>
            )}
        </>
    )
}
