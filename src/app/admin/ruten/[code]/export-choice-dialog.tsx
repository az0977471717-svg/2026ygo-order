// 開團的卡盒、群內剩卡加購還開著時，導出前先選擇：關閉群內加購再導出（建議）或兩邊都賣
// 助手不能關閉群內加購（只有管理員能做）：不傳 onCloseAndExport，改顯示請管理員關閉的說明

export default function ExportChoiceDialog({
    onCloseAndExport,
    onExportBoth,
    onCancel,
}: {
    onCloseAndExport?: () => void
    onExportBoth: () => void
    onCancel: () => void
}) {
    return (
        <div className="fixed inset-0 z-30 bg-black/40 flex items-end sm:items-center justify-center p-4" role="dialog" aria-modal="true">
            <div className="bg-white rounded-2xl shadow-xl w-full max-w-sm p-5 space-y-3">
                <h2 className="font-bold text-slate-800">群內剩卡加購還開著</h2>
                <p className="text-xs text-gray-600">剩卡上露天後，群友也還能在群內買同一批剩卡，兩邊可能重複賣出同一張卡。要怎麼處理？</p>
                {onCloseAndExport ? (
                    <button onClick={onCloseAndExport} className="w-full bg-orange-600 text-white py-2.5 rounded-lg font-bold text-sm">
                        關閉群內加購，再導出（建議）
                    </button>
                ) : (
                    <p className="text-xs text-orange-800 bg-orange-50 rounded px-2 py-1.5">
                        關閉群內加購只有管理員能做。要只在露天賣，請先請管理員關閉，再回來導出。
                    </p>
                )}
                <button onClick={onExportBoth} className="w-full border border-slate-300 text-slate-700 py-2.5 rounded-lg font-bold text-sm">
                    兩邊都賣，直接導出
                </button>
                <p className="text-[11px] text-amber-800 bg-amber-50 rounded px-2 py-1.5">
                    選「兩邊都賣」：群友在群內買走後，露天的數量不會自動減少，要到露天手動調整；露天賣出後，請到開盒配卡調低開出張數（原因填「已在露天售出」）。
                </p>
                <button onClick={onCancel} className="w-full text-xs text-gray-500 underline">
                    取消
                </button>
            </div>
        </div>
    )
}
