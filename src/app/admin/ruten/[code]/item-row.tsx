import { useState } from 'react'
import { formatPrice } from '@/lib/order/bill'
import { MAX_RUTEN_PRICE, buildRutenItemCode, type RutenItem } from '@/lib/ruten/ruten'
import RutenLookup from '@/app/admin/_components/ruten-lookup'
import { shortDate } from './export-helpers'

// 匯出預覽的一列：手機 375px 採兩行卡片排版避免擠壓卡名；點擊已有實卡照的縮圖改彈動作選單（避免 16px ✕ 誤刪）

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
    itemMode = false,
    boxCode,
    onPick,
    onOpenPhoto,
    onRemovePhoto,
    onOpenStock,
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
    itemMode?: boolean
    boxCode?: string
    onPick: (checked: boolean) => void
    onOpenPhoto: () => void
    onRemovePhoto: () => void
    onOpenStock?: () => void // 已上架的品項：開庫存操作（追加撥出、撥回、記賣出）
    onPriceChange: (value: string) => void
    onPriceFocus: (el: HTMLElement) => void
}) {
    const [photoMenu, setPhotoMenu] = useState(false)

    const handleThumbClick = () => {
        if (readOnly || uploading) return
        if (i.rutenImageUrl) setPhotoMenu((v) => !v)
        else onOpenPhoto()
    }

    return (
        <div
            id={`ruten-row-${i.skuId}`}
            className={`px-3 sm:px-4 py-2.5 space-y-2 transition-colors ${!exportOk ? 'opacity-50' : ''} ${highlighted ? 'bg-yellow-100' : ''}`}
        >
            <div className="flex items-center gap-2.5">
                <label className="shrink-0 p-1 -m-1 flex items-center cursor-pointer">
                    <input
                        type="checkbox"
                        checked={picked}
                        disabled={readOnly || !exportOk}
                        onChange={(e) => onPick(e.target.checked)}
                        aria-label={`導出 ${i.cardNumber} ${i.rarity}`}
                        className="w-5 h-5"
                    />
                </label>
                {/* 露天主圖：沒拍實卡照點一下直接拍／選圖；已有實卡照點一下開啟動作選單（更換／移除） */}
                <button
                    type="button"
                    onClick={handleThumbClick}
                    disabled={readOnly || uploading}
                    aria-label={`${i.cardNumber} ${i.rarity} ${
                        i.rutenImageUrl ? (itemMode ? '管理款式照' : '管理實卡照') : itemMode ? '拍款式照或選圖' : '拍實卡照或選圖'
                    }`}
                    className={`relative shrink-0 w-11 h-11 rounded-lg overflow-hidden flex items-center justify-center text-base disabled:opacity-70 ${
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
                                {i.rutenImageUrl ? (itemMode ? '款式照' : '實卡照') : itemMode ? '商品圖' : '參考圖'}
                            </span>
                        </>
                    ) : (
                        '📷'
                    )}
                </button>
                <div className="flex-1 min-w-0 space-y-0.5">
                    {/* 標題完整顯示：單行、太長時左右滑動（不截成 ...） */}
                    <span className="block scroll-line font-bold text-slate-900">{title || '（名稱為空）'}</span>
                    <span className="block scroll-line text-[11px] text-gray-500">
                        {/* 露天公式的基準價：有現貨價用現貨價，沒有用群友價 */}
                    {i.shopPrice != null ? <>現貨價 {formatPrice(i.shopPrice)}・</> : !itemMode && <>群友價 {i.groupPrice === null ? '未定價' : formatPrice(i.groupPrice)}・</>}
                        料號 {buildRutenItemCode(i, { boxCode, itemMode })}
                        {!i.rutenImageUrl && !i.refImageUrl && i.qty > 0 && <span className="text-amber-600">・沒有圖</span>}
                    </span>
                </div>
            </div>

            {photoMenu && i.rutenImageUrl && !readOnly && (
                <div className="flex items-center gap-2 bg-slate-800 text-white rounded-lg p-2 text-xs">
                    <button
                        type="button"
                        onClick={() => {
                            setPhotoMenu(false)
                            onOpenPhoto()
                        }}
                        className="flex-1 bg-emerald-600 py-2 rounded font-bold"
                    >
                        {itemMode ? '📷 更換商品照' : '📷 更換實卡照'}
                    </button>
                    <button
                        type="button"
                        onClick={() => {
                            setPhotoMenu(false)
                            onRemovePhoto()
                        }}
                        className="flex-1 bg-red-600 py-2 rounded font-bold"
                    >
                        {itemMode ? '🗑 移除回商品圖' : '🗑 移除回參考圖'}
                    </button>
                    <button
                        type="button"
                        onClick={() => setPhotoMenu(false)}
                        className="px-2.5 py-2 rounded bg-slate-700 text-slate-200"
                    >
                        取消
                    </button>
                </div>
            )}

            <div className="flex items-center justify-between gap-2 pl-7">
                <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                    <RutenLookup cardNumber={itemMode ? i.name : i.cardNumber} />
                    {i.exportedAt && (
                        <span className="inline-flex items-center gap-1 text-[10px] text-sky-700">
                            <span>
                                {readOnly ? '已導出' : '已上架'} {shortDate(i.exportedAt)}・{readOnly ? '' : '在露天 '}
                                {i.exportedQty ?? '?'}
                                {itemMode ? '件' : '張'}
                            </span>
                            {!readOnly && onOpenStock && (
                                <button onClick={onOpenStock} disabled={busy} className="underline text-sky-700 px-1 py-0.5 disabled:opacity-40">
                                    追加／撥回⋯
                                </button>
                            )}
                        </span>
                    )}
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                    <span className="text-gray-400">$</span>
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
                        className={`w-24 text-right border rounded-lg px-2 py-1.5 disabled:opacity-60 ${
                            changed ? 'bg-amber-50 border-amber-300' : value !== '' ? 'bg-orange-50 border-orange-200' : 'bg-gray-50'
                        }`}
                    />
                    {/* 已上架的品項不再導出（追加撥出在「追加／撥回⋯」）：不顯示可撥張數，避免看成要再上一次 */}
                    <span className="w-10 text-right font-bold">{i.exportedAt && !readOnly ? '' : `× ${i.qty}`}</span>
                </div>
            </div>
        </div>
    )
}
