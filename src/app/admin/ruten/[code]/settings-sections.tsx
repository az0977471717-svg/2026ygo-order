import { useState } from 'react'
import { ITEM_TITLE_VARS, ROUND_UNITS, RUTEN_CONDITIONS, RUTEN_LOCATIONS, RUTEN_STOCK_STATUS, TITLE_MAX, TITLE_VARS, type RutenSettings } from '@/lib/ruten/ruten'
import { RUTEN_CATEGORY_PRESETS } from '@/lib/box/category'

// 露天導出頁的兩個設定表單（預設收合並顯示摘要）：露天價公式、上架設定（值存在上層，改動用 update 回傳）

type Props = { settings: RutenSettings; update: (patch: Partial<RutenSettings>) => void; itemMode?: boolean; defaultCategory?: string }

const field = 'w-full text-sm border rounded-lg px-2 py-1.5 bg-gray-50'

export function PriceFormulaSection({ settings, update }: Props) {
    const [open, setOpen] = useState(false)
    const summary = `×${settings.priceRate || '?'} +${settings.priceAdd || '0'}・${settings.roundTo === '1' ? '不取整' : `進位${settings.roundTo}元`}・低消$${settings.minPrice || '0'}`
    return (
        <section className="bg-white rounded-xl shadow-sm border border-slate-200">
            <button
                type="button"
                onClick={() => setOpen((v) => !v)}
                aria-expanded={open}
                className="w-full flex items-center justify-between gap-2 px-4 py-3 text-left"
            >
                <div className="min-w-0">
                    <h2 className="font-bold text-sm text-slate-700">💲 露天價公式</h2>
                    {!open && <p className="text-[11px] text-gray-500 truncate mt-0.5">{summary}</p>}
                </div>
                <span className="shrink-0 text-xs text-gray-400">{open ? '收合 ▲' : '設定 ▼'}</span>
            </button>
            {open && (
                <div className="px-4 pb-4 pt-2 border-t space-y-3">
                    <p className="text-[11px] text-gray-500">
                        露天價 = 群友價 × 倍率 + 加價，再無條件進位到取整單位，且不低於最低價。可把露天手續費、包材與運費成本算進來。
                    </p>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs text-gray-600">
                        <label className="space-y-1">
                            <span>倍率</span>
                            <input
                                value={settings.priceRate}
                                onChange={(e) => update({ priceRate: e.target.value })}
                                inputMode="decimal"
                                className={field}
                            />
                        </label>
                        <label className="space-y-1">
                            <span>加價（元）</span>
                            <input
                                value={settings.priceAdd}
                                onChange={(e) => update({ priceAdd: e.target.value })}
                                inputMode="numeric"
                                className={field}
                            />
                        </label>
                        <label className="space-y-1">
                            <span>取整單位</span>
                            <select value={settings.roundTo} onChange={(e) => update({ roundTo: e.target.value })} className={field}>
                                {ROUND_UNITS.map((u) => (
                                    <option key={u} value={u}>
                                        {u === '1' ? '個位（不取整）' : `${u} 元`}
                                    </option>
                                ))}
                            </select>
                        </label>
                        <label className="space-y-1">
                            <span>最低價（元）</span>
                            <input
                                value={settings.minPrice}
                                onChange={(e) => update({ minPrice: e.target.value })}
                                inputMode="numeric"
                                className={field}
                            />
                        </label>
                    </div>
                </div>
            )}
        </section>
    )
}

export function ListingSettingsSection({ settings, update, itemMode = false, defaultCategory }: Props) {
    const [open, setOpen] = useState(false)
    const vars = itemMode ? ITEM_TITLE_VARS : TITLE_VARS
    const presetLabel = RUTEN_CATEGORY_PRESETS.find((p) => p.code === settings.rutenCategory)?.label.split('（')[0]
    const nonDefault = !!defaultCategory && settings.rutenCategory !== defaultCategory
    const summary = `類別 ${settings.rutenCategory || '?'}${presetLabel ? `(${presetLabel})` : ''}・${settings.location || '未填地點'}・${settings.condition}・${settings.encoding === 'big5' ? 'Big5' : 'UTF-8'}`
    return (
        <section className="bg-white rounded-xl shadow-sm border border-slate-200">
            <button
                type="button"
                onClick={() => setOpen((v) => !v)}
                aria-expanded={open}
                className="w-full flex items-center justify-between gap-2 px-4 py-3 text-left"
            >
                <div className="min-w-0">
                    <h2 className="font-bold text-sm text-slate-700 flex items-center gap-1.5 flex-wrap">
                        <span>⚙️ 上架設定</span>
                        {nonDefault && (
                            <span className="text-[10px] font-bold bg-amber-100 text-amber-800 px-1.5 py-0.5 rounded">非預設類別</span>
                        )}
                    </h2>
                    {!open && <p className="text-[11px] text-gray-500 truncate mt-0.5">{summary}</p>}
                </div>
                <span className="shrink-0 text-xs text-gray-400">{open ? '收合 ▲' : '設定 ▼'}</span>
            </button>
            {open && (
                <div className="px-4 pb-4 pt-2 border-t space-y-3">
                    <div className="space-y-1.5 text-xs text-gray-600">
                        <label className="block space-y-1">
                            <span className="flex items-center gap-2">
                                <span>露天類別編號（必填，只套用本次，下次會回到預設）</span>
                                {nonDefault && defaultCategory && (
                                    <button
                                        type="button"
                                        onClick={() => update({ rutenCategory: defaultCategory })}
                                        className="text-[11px] text-amber-700 font-bold underline"
                                    >
                                        還原預設（{defaultCategory}）
                                    </button>
                                )}
                            </span>
                            <input
                                value={settings.rutenCategory}
                                onChange={(e) => update({ rutenCategory: e.target.value.trim() })}
                                inputMode="numeric"
                                placeholder="例：000500140020"
                                className={field}
                            />
                        </label>
                        <div className="flex flex-wrap gap-1.5">
                            {RUTEN_CATEGORY_PRESETS.map((p) => (
                                <button
                                    key={p.code}
                                    type="button"
                                    onClick={() => update({ rutenCategory: p.code })}
                                    aria-pressed={settings.rutenCategory === p.code}
                                    className={`text-[11px] px-2.5 py-1 rounded-full border ${
                                        settings.rutenCategory === p.code
                                            ? 'bg-slate-800 border-slate-800 text-white font-bold'
                                            : 'bg-slate-50 border-slate-300 text-slate-700 hover:bg-slate-100'
                                    }`}
                                >
                                    {p.label} {p.code}
                                </button>
                            ))}
                        </div>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs text-gray-600">
                        <label className="space-y-1">
                            <span>自訂賣場分類編號</span>
                            <input
                                value={settings.storeCategory}
                                onChange={(e) => update({ storeCategory: e.target.value })}
                                inputMode="numeric"
                                placeholder="選填"
                                className={field}
                            />
                        </label>
                        <label className="space-y-1">
                            <span>物品所在地</span>
                            <select value={settings.location} onChange={(e) => update({ location: e.target.value })} className={field}>
                                <option value="">（不填）</option>
                                {RUTEN_LOCATIONS.map((l) => (
                                    <option key={l} value={l}>
                                        {l}
                                    </option>
                                ))}
                            </select>
                        </label>
                        <label className="space-y-1">
                            <span>物品新舊</span>
                            <select value={settings.condition} onChange={(e) => update({ condition: e.target.value })} className={field}>
                                {RUTEN_CONDITIONS.map((c) => (
                                    <option key={c} value={c}>
                                        {c}
                                    </option>
                                ))}
                            </select>
                        </label>
                        <label className="space-y-1">
                            <span>備貨狀態</span>
                            <select value={settings.stockStatus} onChange={(e) => update({ stockStatus: e.target.value })} className={field}>
                                {Object.entries(RUTEN_STOCK_STATUS).map(([v, label]) => (
                                    <option key={v} value={v}>
                                        {label}
                                    </option>
                                ))}
                            </select>
                        </label>
                        <label className="space-y-1">
                            <span>檔案編碼</span>
                            <select
                                value={settings.encoding}
                                onChange={(e) => update({ encoding: e.target.value as RutenSettings['encoding'] })}
                                className={field}
                            >
                                <option value="big5">Big5（同 Excel 另存 CSV，建議）</option>
                                <option value="utf8">UTF-8</option>
                            </select>
                        </label>
                    </div>
                    <label className="block space-y-1 text-xs text-gray-600">
                        <span>
                            物品名稱範本（限 {TITLE_MAX} 字，超過會截斷）・可用 {vars.join(' ')}
                        </span>
                        <input value={settings.titleTemplate} onChange={(e) => update({ titleTemplate: e.target.value })} className={field} />
                    </label>
                    <label className="block space-y-1 text-xs text-gray-600">
                        <span>
                            物品說明（選填，可用 HTML）・可用 {vars.join(' ')}，每項帶入自己的資料
                            <span className="block text-[10px] text-gray-400">
                                {itemMode
                                    ? '露天禁止大量用相同圖文刊登不同商品，建議放入 {商品名稱}、{款式} 等變數，讓每項說明不同。'
                                    : '露天禁止大量用相同圖文刊登不同商品，建議放入卡號、卡名等變數，讓每項說明不同。'}
                            </span>
                        </span>
                        <textarea rows={3} value={settings.description} onChange={(e) => update({ description: e.target.value })} className={field} />
                    </label>
                </div>
            )}
        </section>
    )
}
