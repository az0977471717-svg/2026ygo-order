import { MAX_PRICE } from '@/lib/order/bill'
import RutenLookup from '@/app/admin/_components/ruten-lookup'
import type { SkuRow } from '@/app/admin/_components/sku-rows'

// 定價頁的一個品項：卡號、卡名、訂購 / 配到張數、單價欄
// 定版後已有價格的品項不能直接改（唯讀），要按「改價」填新價格、原因與類型
// readOnly：助手只看價格，不能改也不能改價（只有管理員能定價）

// kind：CORRECTION 修正價格（已結帳的退差價）/ MARKET 行情調整（已結帳的不退款），必選
export type Repricing = { skuId: number; price: string; reason: string; kind: '' | 'CORRECTION' | 'MARKET' }

export default function PriceRow({
    row: r,
    value,
    changed,
    locked,
    readOnly = false,
    published,
    highlighted,
    busy,
    repricing,
    onChange,
    onFocus,
    onToggleReprice,
    onRepricingChange,
    onRepriceSubmit,
}: {
    row: SkuRow
    value: string // 單價欄目前的值（草稿優先）
    changed: boolean // 有改過還沒存
    locked: boolean // 已定版且已有價格：唯讀，要用「改價」
    readOnly?: boolean
    published: boolean // 已公布配卡：顯示配到張數
    highlighted: boolean
    busy: boolean
    repricing: Repricing | null // 正在改價的是這一列時才有值
    onChange: (value: string) => void
    onFocus?: (el: HTMLElement) => void
    onToggleReprice: () => void
    onRepricingChange: (next: Repricing | null) => void
    onRepriceSubmit: () => void
}) {
    return (
        <div id={`sku-row-${r.skuId}`}>
            <div className={`flex items-center gap-2 py-2 transition-colors ${highlighted ? 'bg-yellow-100 -mx-2 px-2 rounded-lg' : ''}`}>
                <div className="flex-1 min-w-0">
                    {/* 卡號旁：到露天查價（新分頁）、複製卡號 */}
                    <div className="flex items-center gap-1.5 text-[10px] text-gray-400">
                        <span className="truncate">{r.cardNumber}</span>
                        <RutenLookup cardNumber={r.cardNumber} />
                    </div>
                    <div className="flex items-center gap-1.5 min-w-0">
                        <span className="text-sm font-bold truncate">{r.name}</span>
                        <span className="shrink-0 text-xs font-normal bg-slate-100 px-1.5 rounded">{r.rarity}</span>
                    </div>
                    {r.demand > 0 && (
                        <div className="text-[10px] text-gray-500">
                            訂購 {r.demand} 張{published && `・配到 ${r.allocated} 張`}
                        </div>
                    )}
                </div>
                <span className="text-gray-400 text-sm">$</span>
                <input
                    type="number"
                    inputMode="numeric"
                    min={0}
                    max={MAX_PRICE}
                    value={value}
                    onChange={(e) => onChange(e.target.value)}
                    onFocus={(e) => onFocus?.(e.currentTarget)}
                    readOnly={locked || readOnly}
                    placeholder="未定價"
                    id={`sku-price-${r.skuId}`}
                    aria-label={`${r.cardNumber} ${r.name} ${r.rarity} 單價`}
                    className={`w-24 text-right text-sm border rounded-lg px-2 py-1.5 ${
                        locked || readOnly ? 'bg-gray-100 text-gray-500' : changed ? 'bg-amber-50 border-amber-300' : 'bg-gray-50'
                    }`}
                />
                {locked && !readOnly && (
                    <button
                        onClick={onToggleReprice}
                        disabled={busy}
                        className="shrink-0 text-xs border border-slate-300 rounded px-2 py-1.5 text-slate-600 disabled:opacity-40"
                    >
                        改價
                    </button>
                )}
            </div>
            {repricing && (
                <div className="bg-amber-50 border border-amber-200 rounded-lg p-2.5 mb-2 space-y-2 text-xs">
                    <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                        <div className="flex items-center gap-2 shrink-0">
                            <span className="shrink-0 text-gray-600">新價格 $</span>
                            <input
                                type="number"
                                inputMode="numeric"
                                min={0}
                                max={MAX_PRICE}
                                value={repricing.price}
                                onChange={(e) => onRepricingChange({ ...repricing, price: e.target.value })}
                                onFocus={(e) => onFocus?.(e.currentTarget)}
                                aria-label="新價格"
                                className="w-28 text-right border rounded px-2 py-1.5 bg-white"
                            />
                        </div>
                        <input
                            value={repricing.reason}
                            onChange={(e) => onRepricingChange({ ...repricing, reason: e.target.value })}
                            onFocus={(e) => onFocus?.(e.currentTarget)}
                            placeholder="改價原因（會顯示給玩家）"
                            aria-label="改價原因"
                            className="flex-1 min-w-0 border rounded px-2 py-1.5 bg-white"
                        />
                    </div>
                    {/* 改價類型（必選）：決定已結帳的玩家要不要退款 */}
                    <div className="space-y-1">
                        <label className="flex items-start gap-1.5">
                            <input
                                type="radio"
                                name={`reprice-kind-${r.skuId}`}
                                checked={repricing.kind === 'CORRECTION'}
                                onChange={() => onRepricingChange({ ...repricing, kind: 'CORRECTION' })}
                                className="mt-0.5"
                            />
                            <span>
                                <strong>修正價格</strong>（訂錯價）：已結帳的玩家降價時自動記一筆退款
                            </span>
                        </label>
                        <label className="flex items-start gap-1.5">
                            <input
                                type="radio"
                                name={`reprice-kind-${r.skuId}`}
                                checked={repricing.kind === 'MARKET'}
                                onChange={() => onRepricingChange({ ...repricing, kind: 'MARKET' })}
                                className="mt-0.5"
                            />
                            <span>
                                <strong>行情調整</strong>（折舊跌價、上調）：已結帳的不退款，還沒結帳的玩家會看到調整說明
                            </span>
                        </label>
                    </div>
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <span className="text-amber-800">不論哪一種，還沒結帳的玩家都用新價格；漲價不向已結帳的玩家補收。</span>
                        <span className="flex gap-2 shrink-0 justify-end">
                            <button onClick={() => onRepricingChange(null)} disabled={busy} className="px-2 py-1 underline text-gray-500">
                                取消
                            </button>
                            <button
                                onClick={onRepriceSubmit}
                                disabled={busy || repricing.price.trim() === '' || !repricing.reason.trim() || !repricing.kind}
                                className="bg-amber-600 text-white px-3 py-1.5 rounded font-bold disabled:opacity-40"
                            >
                                確定改價
                            </button>
                        </span>
                    </div>
                </div>
            )}
        </div>
    )
}
