'use client'

import { useState } from 'react'
import { COMMON_VARIANTS, SINGLE_VARIANT, isSingleVariant, validateItemVariants } from '@/lib/box/category'

// 周邊商品的款式選擇器：「只有一種（不拆款式）」vs「分多款各別賣（每款獨立記數量與價格）」
// - 「只有一種」底層存成 [SINGLE_VARIANT]，與既有料號、批次填寫、露天導出完全相容
// - 切換限制：任何已鎖定（已導出露天或有上架數量）的款式不可移除，因此無法切換模式；提示不可引導已上架商品清除導出標記
// - 「分多款」至少要 2 個款式才能儲存；提供「這個周邊已用過的款式 + 顏色類常用快選」＋自由輸入

const MAX_LEN = 20

export default function VariantPicker({
    itemName,
    value,
    onChange,
    boxVariants,
    locked = [],
}: {
    itemName: string
    value: string[]
    onChange: (next: string[]) => void
    boxVariants: string[]
    locked?: string[]
}) {
    const isSingle = value.length === 1 && isSingleVariant(value[0])
    const [mode, setMode] = useState<'single' | 'multi'>(isSingle ? 'single' : 'multi')
    const [draft, setDraft] = useState('')
    const [switchHint, setSwitchHint] = useState('')

    const hasLockedSingle = locked.some((r) => isSingleVariant(r))
    const hasLockedMulti = locked.some((r) => !isSingleVariant(r))
    const variants = value.filter((v) => !isSingleVariant(v))

    // 快選：這個周邊已用過的款式 + 顏色／表面常用快選（排除單一款式與目前已選）
    const quickOptions = [...new Set([...boxVariants, ...COMMON_VARIANTS])].filter(
        (v) => !isSingleVariant(v) && !variants.includes(v)
    )

    const switchToSingle = () => {
        if (hasLockedMulti) {
            setSwitchHint(
                '有款式已經在露天上架或有設定上架數量，不能切回「只有一種」。如果導出後其實沒有上傳到露天，可以到露天導出頁清除導出標記（未導出則將數量調為 0）。'
            )
            return
        }
        setSwitchHint('')
        setMode('single')
        onChange([SINGLE_VARIANT])
    }

    const switchToMulti = () => {
        if (hasLockedSingle) {
            setSwitchHint(
                '這個商品已經在露天上架或有設定上架數量，不能改成「分多款」。如果導出後其實沒有上傳到露天，可以到露天導出頁清除導出標記（未導出則將數量調為 0）。'
            )
            return
        }
        setSwitchHint('')
        setMode('multi')
        onChange(variants)
    }

    const addVariant = (raw: string) => {
        const clean = raw.trim().slice(0, MAX_LEN)
        if (!clean || isSingleVariant(clean) || variants.includes(clean)) return
        setSwitchHint('')
        onChange([...variants, clean])
    }

    const removeVariant = (v: string) => {
        if (locked.includes(v)) return
        onChange(variants.filter((x) => x !== v))
    }

    const submitDraft = () => {
        if (isSingleVariant(draft)) {
            setSwitchHint('如果只有一種，請直接選上方的「只有一種」。')
            setDraft('')
            return
        }
        addVariant(draft)
        setDraft('')
    }

    const validationError = mode === 'multi' ? validateItemVariants(variants) : ''

    return (
        <div className="space-y-2">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5" role="radiogroup" aria-label="款式模式">
                <button
                    type="button"
                    role="radio"
                    aria-checked={mode === 'single'}
                    onClick={switchToSingle}
                    className={`rounded-lg border px-3 py-2 text-left transition ${
                        mode === 'single'
                            ? 'border-slate-800 bg-slate-800 text-white'
                            : hasLockedMulti
                              ? 'border-slate-200 bg-gray-100 text-gray-400'
                              : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                >
                    <span className="block text-xs font-bold">只有一種（不拆款式）</span>
                    <span className={`block text-[10px] mt-0.5 ${mode === 'single' ? 'text-slate-200' : 'text-gray-500'}`}>
                        例如「黑色 100入」寫在商品名稱即可
                    </span>
                </button>
                <button
                    type="button"
                    role="radio"
                    aria-checked={mode === 'multi'}
                    onClick={switchToMulti}
                    className={`rounded-lg border px-3 py-2 text-left transition ${
                        mode === 'multi'
                            ? 'border-slate-800 bg-slate-800 text-white'
                            : hasLockedSingle
                              ? 'border-slate-200 bg-gray-100 text-gray-400'
                              : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                >
                    <span className="block text-xs font-bold">分多款各別賣</span>
                    <span className={`block text-[10px] mt-0.5 ${mode === 'multi' ? 'text-slate-200' : 'text-gray-500'}`}>
                        每款獨立記數量與價格（至少 2 款）
                    </span>
                </button>
            </div>

            {switchHint && <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5">{switchHint}</p>}

            {mode === 'multi' && (
                <div className="bg-white border border-slate-200 rounded-lg p-2.5 space-y-2.5">
                    <p className="text-[11px] text-gray-600 leading-relaxed">
                        每加一個款式就會拆成一筆獨立品項。若「黑色 100入」是同一個商品，請直接寫在商品名稱裡並選「只有一種」；同商品有黑、白兩種要分開賣，才在這裡各加一項。
                    </p>

                    {quickOptions.length > 0 && (
                        <div className="space-y-1">
                            <span className="block text-[10px] text-gray-500">點一下快速加入：</span>
                            <div className="flex flex-wrap gap-1.5">
                                {quickOptions.map((opt) => (
                                    <button
                                        key={opt}
                                        type="button"
                                        onClick={() => addVariant(opt)}
                                        className="text-xs px-2.5 py-1 rounded-full border border-slate-300 bg-slate-50 text-slate-700 hover:bg-slate-100 font-medium"
                                    >
                                        ＋ {opt}
                                    </button>
                                ))}
                            </div>
                        </div>
                    )}

                    <div className="flex gap-1.5">
                        <input
                            value={draft}
                            onChange={(e) => setDraft(e.target.value)}
                            onKeyDown={(e) => {
                                if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                                    e.preventDefault()
                                    submitDraft()
                                }
                            }}
                            maxLength={MAX_LEN}
                            placeholder="或自行輸入款式，例：深藍、霧面黑"
                            aria-label="輸入款式名稱"
                            className="flex-1 min-w-0 text-sm border rounded-lg px-2.5 py-1.5 bg-gray-50"
                        />
                        <button
                            type="button"
                            onClick={submitDraft}
                            disabled={!draft.trim()}
                            className="shrink-0 bg-slate-800 text-white text-xs font-bold px-3 rounded-lg disabled:opacity-40"
                        >
                            ＋ 加入
                        </button>
                    </div>

                    {variants.length > 0 ? (
                        <div className="space-y-1">
                            <p className="text-[11px] font-bold text-slate-700">將建立 {variants.length} 筆品項：</p>
                            <ul className="divide-y border rounded-lg bg-slate-50/70">
                                {variants.map((v) => {
                                    const isLocked = locked.includes(v)
                                    return (
                                        <li key={v} className="flex items-center gap-2 px-2.5 py-1.5 text-xs">
                                            <span className="flex-1 min-w-0 truncate">
                                                <span className="text-gray-600">{itemName.trim() || '（商品名稱）'}</span>{' '}
                                                <strong className="text-slate-900">{v}</strong>
                                            </span>
                                            {isLocked ? (
                                                <span
                                                    className="shrink-0 text-[10px] font-bold text-blue-700 bg-blue-50 px-1.5 py-0.5 rounded"
                                                    title="這個款式已經在露天上架或有設定上架數量，不能移除。如果導出後其實沒有上傳到露天，可以到露天導出頁清除導出標記。"
                                                >
                                                    ★ 鎖定
                                                </span>
                                            ) : (
                                                <button
                                                    type="button"
                                                    onClick={() => removeVariant(v)}
                                                    aria-label={`移除款式 ${v}`}
                                                    className="shrink-0 text-gray-400 hover:text-red-600 px-1 font-bold"
                                                >
                                                    ✕
                                                </button>
                                            )}
                                        </li>
                                    )
                                })}
                            </ul>
                        </div>
                    ) : (
                        <p className="text-[11px] text-amber-700">請至少加入 2 個款式。</p>
                    )}

                    {variants.length > 0 && validationError && <p className="text-[11px] text-amber-700">{validationError}</p>}
                </div>
            )}
        </div>
    )
}
