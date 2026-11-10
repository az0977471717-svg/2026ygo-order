import type { SkuRow } from '@/app/admin/_components/sku-rows'
import type { AppendMode } from './use-append-mode'

// 「📦 追加開盒中」說明與依稀有度批次追加
// targets：目前選的稀有度涵蓋的品項（有人訂購 + 無人訂購）；rowsLoaded：無人訂購的品項是否已載入

export default function AppendPanel({
    append,
    rarities,
    targets,
    rowsLoaded,
    isPublished,
}: {
    append: AppendMode
    rarities: string[]
    targets: SkuRow[]
    rowsLoaded: boolean
    isPublished: boolean
}) {
    return (
        <div className="bg-sky-50 border border-sky-300 rounded-xl p-3 space-y-2 text-sm">
            <p className="font-bold text-sky-900">📦 追加開盒中</p>
            <p className="text-[11px] text-sky-900">
                在每一行填<strong>這次新開出幾張</strong>（+N），存檔時加到原本的張數上，原本的紀錄不會被改動。有填的列會標藍色。
                {isPublished && ' 已經公布配卡了：新開出的卡會先依號碼牌補給還在排隊、沒配到的群友，補完剩下的才變剩卡。'}
            </p>
            <div className="text-xs font-bold text-slate-700">⚡ 依稀有度批次追加</div>
            <div className="flex flex-wrap gap-1.5">
                {rarities.map((rarity) => {
                    const on = append.rarities.includes(rarity)
                    return (
                        <button
                            key={rarity}
                            onClick={() => append.toggleRarity(rarity)}
                            aria-pressed={on}
                            className={`text-xs font-bold px-2.5 py-1 rounded-full border ${
                                on ? 'bg-slate-800 text-white border-slate-800' : 'bg-white text-slate-600 border-slate-300'
                            }`}
                        >
                            {rarity}
                        </button>
                    )
                })}
            </div>
            <div className="flex items-center gap-2">
                <span className="text-gray-500">+</span>
                <input
                    type="number"
                    inputMode="numeric"
                    min={1}
                    max={999}
                    value={append.batchQty}
                    onChange={(e) => append.setBatchQty(e.target.value)}
                    placeholder="張數"
                    aria-label="批次追加的張數"
                    className="w-20 text-center text-sm border rounded-lg px-2 py-1.5 bg-white"
                />
                <button
                    onClick={() => append.applyBatch(targets)}
                    disabled={!append.batch.valid || targets.length === 0 || !rowsLoaded}
                    className="flex-1 bg-sky-600 text-white py-2 rounded-lg font-bold text-xs disabled:opacity-40"
                >
                    {!rowsLoaded
                        ? '載入品項中...'
                        : append.rarities.length === 0
                          ? '請先選稀有度'
                          : `每項 +${append.batch.valid ? append.batch.value : 'N'}（${targets.length} 個品項）`}
                </button>
            </div>
            <p className="text-[10px] text-gray-500">批次追加會覆蓋這些品項目前填的追加張數，可再逐項改。</p>
        </div>
    )
}
