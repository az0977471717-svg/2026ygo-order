'use client'

import { useState } from 'react'
import { COMMON_RARITIES, sortRarities } from '@/lib/box/rarity'
import { COMMON_VARIANTS, addItemVariant } from '@/lib/box/category'

// 稀有度選擇器：已選的顯示成標籤（✕ 移除），用下拉選單新增
// - 選項 = 常見稀有度 + 這盒已用過的稀有度（扣掉已選的）
// - 選單最後的「自訂…」可輸入新的稀有度
// - locked：已經有人訂過的稀有度，不能移除

const CUSTOM = '__custom__'
const MAX_LEN = 20

export default function RarityPicker({
    value,
    onChange,
    boxRarities,
    locked = [],
    itemMode = false,
}: {
    value: string[]
    onChange: (next: string[]) => void
    boxRarities: string[]
    locked?: string[]
    itemMode?: boolean
}) {
    const [custom, setCustom] = useState<string | null>(null) // null = 沒在輸入自訂

    const presets = itemMode ? [...COMMON_VARIANTS] : [...COMMON_RARITIES]
    const options = itemMode
        ? [...new Set([...presets, ...boxRarities])].filter((r) => !value.includes(r))
        : sortRarities(
              [...new Set([...presets, ...boxRarities])].filter((r) => !value.includes(r)),
              (r) => r
          )

    const add = (rarity: string) => {
        const r = rarity.trim().slice(0, MAX_LEN)
        if (!r || value.includes(r)) return
        onChange(itemMode ? addItemVariant(value, r, locked) : [...value, r])
    }

    const addCustom = () => {
        if (custom === null) return
        add(custom)
        setCustom(null)
    }

    return (
        <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-1.5">
                {value.length === 0 && <span className="text-[11px] text-amber-700">{itemMode ? '請選擇款式（至少一種）' : '請選擇稀有度（至少一種）'}</span>}
                {value.map((r) => {
                    const isLocked = locked.includes(r)
                    return (
                        <span
                            key={r}
                            className={`inline-flex items-center gap-1 text-xs font-bold px-2 py-0.5 rounded-full ${
                                isLocked ? 'bg-blue-50 text-blue-700' : 'bg-slate-800 text-white'
                            }`}
                            title={isLocked ? '已經有人訂過，不能移除' : undefined}
                        >
                            {r}
                            {isLocked ? (
                                <span aria-hidden>★</span>
                            ) : (
                                <button
                                    type="button"
                                    onClick={() => onChange(value.filter((x) => x !== r))}
                                    aria-label={`移除 ${r}`}
                                    className="leading-none opacity-70 hover:opacity-100"
                                >
                                    ✕
                                </button>
                            )}
                        </span>
                    )
                })}
            </div>

            {custom === null ? (
                <select
                    value=""
                    onChange={(e) => {
                        if (e.target.value === CUSTOM) setCustom('')
                        else add(e.target.value)
                    }}
                    aria-label={itemMode ? '新增款式' : '新增稀有度'}
                    className="w-full text-sm border rounded-lg px-2 py-1 bg-gray-50"
                >
                    <option value="">{itemMode ? '＋ 新增款式…' : '＋ 新增稀有度…'}</option>
                    {options.map((r) => (
                        <option key={r} value={r}>
                            {r}
                        </option>
                    ))}
                    <option value={CUSTOM}>自訂…</option>
                </select>
            ) : (
                <div className="flex gap-2">
                    <input
                        autoFocus
                        value={custom}
                        onChange={(e) => setCustom(e.target.value)}
                        onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                                e.preventDefault()
                                addCustom()
                            }
                            if (e.key === 'Escape') setCustom(null)
                        }}
                        maxLength={MAX_LEN}
                        placeholder="輸入稀有度，例：PSERORR"
                        aria-label="自訂稀有度"
                        className="flex-1 min-w-0 text-sm border rounded-lg px-2 py-1 bg-gray-50"
                    />
                    <button
                        type="button"
                        onClick={addCustom}
                        disabled={!custom.trim()}
                        className="shrink-0 text-xs bg-slate-800 text-white px-3 rounded-lg font-bold disabled:opacity-40"
                    >
                        加入
                    </button>
                    <button type="button" onClick={() => setCustom(null)} className="shrink-0 text-xs underline text-gray-500">
                        取消
                    </button>
                </div>
            )}
        </div>
    )
}
