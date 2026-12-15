import { formatPrice } from '@/lib/order/bill'
import { MAX_RUTEN_PRICE, type RutenItem } from '@/lib/ruten/ruten'
import RutenLookup from '@/app/admin/_components/ruten-lookup'
import { shortDate } from './export-helpers'

// 匯出預覽的一列：勾選、露天主圖、標題與群友價、導出標記、露天價欄、張數
// 價格與能否導出都由上層算好傳進來，這裡只負責顯示與回報操作

export default function ItemRow({
    item: i,
    title,
    formula,
    value,
    changed,
    exportOk,
    picked,
    highlighted,
    uploading,
    busy,
    readOnly = false,
    onPick,
    onOpenPhoto,
    onRemovePhoto,
    onClearExported,
    onPriceChange,
    onPriceFocus,
}: {
    item: RutenItem
    title: string
    formula: number | null // 公式價（露天價欄留空時的灰字）
    value: string // 露天價欄目前的值（草稿優先）
    changed: boolean // 露天價有改過還沒存
    exportOk: boolean
    picked: boolean
    highlighted: boolean
    uploading: boolean
    busy: boolean
    readOnly?: boolean
    onPick: (checked: boolean) => void
    onOpenPhoto: () => void
    onRemovePhoto: () => void
    onClearExported: () => void
    onPriceChange: (value: string) => void
    onPriceFocus: (el: HTMLElement) => void
}) {
    return (
        <div
            id={`ruten-row-${i.skuId}`}
            className={`flex items-center gap-2 px-4 py-2 transition-colors ${!exportOk ? 'opacity-50' : ''} ${highlighted ? 'bg-yellow-100' : ''}`}
        >
            <input
                type="checkbox"
                checked={picked}
                disabled={readOnly || !exportOk}
                onChange={(e) => onPick(e.target.checked)}
                aria-label={`導出 ${i.cardNumber} ${i.rarity}`}
                className="shrink-0 w-4 h-4"
            />
            {/* 露天主圖：有實卡照顯示實卡照（右上角 ✕ 拿掉）；沒有就顯示參考圖（卡片管理的卡圖，不會被刪）；都沒有是虛線相機框。點縮圖拍照／選圖換成實卡照 */}
            <span className="relative shrink-0 w-10 h-10">
                <button
                    onClick={onOpenPhoto}
                    disabled={readOnly || uploading}
                    aria-label={`${i.cardNumber} ${i.rarity} ${i.rutenImageUrl ? '更換實卡照' : '拍實卡照或選圖'}`}
                    className={`relative w-10 h-10 rounded-md overflow-hidden flex items-center justify-center text-base disabled:opacity-70 ${
                        i.rutenImageUrl || i.refImageUrl ? 'border border-slate-200' : 'border border-dashed border-amber-400 bg-amber-50'
                    }`}
                >
                    {uploading ? (
                        <span className="text-[9px] text-gray-500">上傳中</span>
                    ) : i.rutenImageUrl || i.refImageUrl ? (
                        <>
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img src={i.rutenImageUrl ?? i.refImageUrl ?? ''} alt="" loading="lazy" decoding="async" className="w-full h-full object-cover" />
                            <span
                                className={`absolute inset-x-0 bottom-0 text-[8px] leading-3 text-center text-white ${i.rutenImageUrl ? 'bg-emerald-700/85' : 'bg-slate-900/75'}`}
                            >
                                {i.rutenImageUrl ? '實卡照' : '參考圖'}
                            </span>
                        </>
                    ) : (
                        '📷'
                    )}
                </button>
                {!readOnly && i.rutenImageUrl && !uploading && (
                    <button
                        onClick={onRemovePhoto}
                        aria-label={`拿掉 ${i.cardNumber} ${i.rarity} 的實卡照（改回參考圖）`}
                        className="absolute -top-1.5 -right-1.5 w-4 h-4 rounded-full bg-slate-700 text-white text-[9px] leading-4"
                    >
                        ✕
                    </button>
                )}
            </span>
            <span className="flex-1 min-w-0">
                {/* 標題完整顯示：單行、太長時左右滑動（不截成 ...） */}
                <span className="block scroll-line font-bold">{title || '（名稱為空）'}</span>
                <span className="flex items-center gap-1.5 text-[10px] text-gray-400">
                    <span className="flex-1 min-w-0 scroll-line">
                        群友價 {i.groupPrice === null ? '未定價' : formatPrice(i.groupPrice)}・料號 {i.cardNumber}-{i.rarity}
                        {!i.rutenImageUrl && !i.refImageUrl && i.qty > 0 && <span className="text-amber-600">・沒有圖</span>}
                    </span>
                    {/* 到露天查價（新分頁）、複製卡號 */}
                    <RutenLookup cardNumber={i.cardNumber} />
                </span>
                {i.exportedAt && (
                    <span className="flex items-center gap-1.5 text-[10px] text-sky-700">
                        <span>
                            已導出 {shortDate(i.exportedAt)}・{i.exportedQty ?? '?'} 張
                            {i.exportedQty !== i.qty && <span className="text-amber-700">（目前剩 {i.qty} 張）</span>}
                        </span>
                        {!readOnly && (
                            <button onClick={onClearExported} disabled={busy} className="underline text-gray-400 disabled:opacity-40">
                                清除
                            </button>
                        )}
                    </span>
                )}
            </span>
            <span className="shrink-0 text-gray-400">$</span>
            <input
                type="number"
                inputMode="numeric"
                min={0}
                max={MAX_RUTEN_PRICE}
                value={value}
                disabled={readOnly}
                onChange={(e) => onPriceChange(e.target.value)}
                placeholder={formula === null ? '無價格' : String(formula)}
                id={`ruten-price-${i.skuId}`}
                onFocus={(e) => onPriceFocus(e.currentTarget)}
                aria-label={`${i.cardNumber} ${i.rarity} 露天價`}
                className={`w-24 shrink-0 text-right border rounded-lg px-2 py-1 disabled:opacity-60 ${
                    changed ? 'bg-amber-50 border-amber-300' : value !== '' ? 'bg-orange-50 border-orange-200' : 'bg-gray-50'
                }`}
            />
            <span className="shrink-0 w-12 text-right font-bold">× {i.qty}</span>
        </div>
    )
}
