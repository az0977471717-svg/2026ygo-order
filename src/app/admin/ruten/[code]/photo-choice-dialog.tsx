// 勾選的品項有沒拍實卡照、但有參考卡圖的：導出前三選一
// 用參考卡圖補上（預設、放最上面）／留空照樣導出／取消
// 有實卡照的品項一律用實卡照，不受這裡的選擇影響（lib/ruten/ruten exportImage）

export type PhotoMode = 'ref' | 'blank'

export default function PhotoChoiceDialog({
    missing,
    withRef,
    onChoose,
}: {
    missing: number // 沒有實卡照的品項數
    withRef: number // 其中有參考卡圖的品項數
    onChoose: (mode: PhotoMode | null) => void // null = 取消
}) {
    const noRef = missing - withRef
    return (
        <div className="fixed inset-0 z-30 bg-black/40 flex items-end sm:items-center justify-center p-4" role="dialog" aria-modal="true">
            <div className="bg-white rounded-2xl shadow-xl w-full max-w-sm p-5 space-y-3">
                <h2 className="font-bold text-slate-800">📷 有 {missing} 項沒有實卡照</h2>
                <p className="text-xs text-gray-600">
                    其中 {withRef} 項有參考卡圖（卡片管理的卡圖），可以先拿來當露天的「圖片1」。
                    {noRef > 0 && ` 另外 ${noRef} 項連參考卡圖也沒有，會留空。`}
                </p>
                <button onClick={() => onChoose('ref')} autoFocus className="w-full bg-orange-600 text-white py-2.5 rounded-lg font-bold text-sm">
                    用參考卡圖補上（{withRef} 項）
                </button>
                <button onClick={() => onChoose('blank')} className="w-full border border-slate-300 text-slate-700 py-2.5 rounded-lg font-bold text-sm">
                    留空，照樣導出
                </button>
                <p className="text-[11px] text-amber-800 bg-amber-50 rounded px-2 py-1.5">
                    參考卡圖一張卡一張、不分稀有度，露天主圖可能和實際的稀有度不同。之後補拍實卡照，下次導出會改用實卡照；已上架的要到露天後台換圖。
                </p>
                <button onClick={() => onChoose(null)} className="w-full text-xs text-gray-500 underline">
                    取消
                </button>
            </div>
        </div>
    )
}
