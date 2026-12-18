'use client'

import { useRef } from 'react'
import { COMMON_VARIANTS, isSingleVariant, normalizeItemVariants } from '@/lib/box/category'

// 周邊商品的可編輯款式清單：
// - 「只有一種」＝ 只有 1 列而且名字留空（底層存成「單一款式」）
// - 每一列都能直接改名（保留同一筆 CardSku 的 id、價格、數量、照片與導出紀錄）
// - 已經導出到露天的款式改名時只提醒不擋；只有進行中上架有數量或已導出的列不能移除
// - 點快選優先填入第一個空白列，沒有空白列才新增一列

const MAX_LEN = 20
const MAX_ROWS = 20

export type VariantRow = {
    key: string
    skuId?: number
    originalName?: string // 既有款式原本的顯示名（'' 代表原本是單一款式）
    name: string
    locked?: boolean
    activeQty?: number
    activeExported?: boolean
}

export function createEmptyVariantRows(): VariantRow[] {
    return [{ key: 'new-0', name: '' }]
}

export default function VariantPicker({
    itemName,
    value,
    onChange,
    boxVariants,
    isEditing = false,
}: {
    itemName: string
    value: VariantRow[]
    onChange: (next: VariantRow[]) => void
    boxVariants: string[]
    isEditing?: boolean
}) {
    const seqRef = useRef(1)
    const nextKey = () => `new-${seqRef.current++}`

    const currentNames = new Set(value.map((r) => r.name.trim()).filter(Boolean))
    // 快選：這個周邊已用過的款式 + 顏色／表面常用快選（排除「單一款式」與目前已填的名稱）
    const quickOptions = [...new Set([...boxVariants, ...COMMON_VARIANTS])].filter(
        (v) => !isSingleVariant(v) && !currentNames.has(v)
    )

    const updateName = (key: string, name: string) => {
        onChange(value.map((r) => (r.key === key ? { ...r, name: name.slice(0, MAX_LEN) } : r)))
    }

    const addEmptyRow = () => {
        if (value.length >= MAX_ROWS) return
        onChange([...value, { key: nextKey(), name: '' }])
    }

    const pickQuick = (label: string) => {
        // 優先填入第一個空白列，沒有空白列才新增一列（手機連點「＋黑」「＋白」不會留下空列）
        const emptyIdx = value.findIndex((r) => !r.name.trim())
        if (emptyIdx >= 0) {
            onChange(value.map((r, idx) => (idx === emptyIdx ? { ...r, name: label } : r)))
            return
        }
        if (value.length >= MAX_ROWS) return
        onChange([...value, { key: nextKey(), name: label }])
    }

    const removeRow = (row: VariantRow) => {
        if (row.locked) return
        if (value.length <= 1) {
            // 只剩 1 列時，點清除把名字清空回到「只有一種」，保留原本的 skuId
            onChange([{ ...row, name: '' }])
            return
        }
        onChange(value.filter((r) => r.key !== row.key))
    }

    const validation = normalizeItemVariants(value.map((r) => ({ skuId: r.skuId, name: r.name })))
    const error = 'error' in validation ? validation.error : ''
    const showPreview = !error && !(value.length === 1 && (!value[0].name.trim() || isSingleVariant(value[0].name)))
    const baseName = itemName.trim() || '（商品名稱）'

    return (
        <div className="space-y-2">
            <div className="space-y-1.5">
                {value.map((row, idx) => {
                    const statusParts = [
                        (row.activeQty ?? 0) > 0 && `數量 ${row.activeQty}`,
                        row.activeExported && '已導出',
                    ].filter(Boolean)
                    const exportedRenamed =
                        !!row.activeExported && row.skuId !== undefined && row.name.trim() !== (row.originalName ?? '')
                    const canClearSingle = value.length === 1 && row.name.trim() !== ''
                    const showRemoveBtn = value.length > 1 || canClearSingle

                    return (
                        <div key={row.key} className="space-y-1">
                            <div className="flex items-center gap-1.5">
                                <input
                                    value={row.name}
                                    onChange={(e) => updateName(row.key, e.target.value)}
                                    maxLength={MAX_LEN}
                                    placeholder={
                                        value.length === 1 ? '留空＝只有一種（例：黑、白、透明）' : `款式 ${idx + 1}（例：黑、白）`
                                    }
                                    aria-label={`款式 ${idx + 1}`}
                                    className="flex-1 min-w-0 text-sm border rounded-lg px-2.5 py-1.5 bg-white"
                                />
                                {statusParts.length > 0 && (
                                    <span
                                        className="shrink-0 text-[10px] font-bold bg-blue-50 text-blue-700 px-1.5 py-0.5 rounded whitespace-nowrap"
                                        title="進行中上架已有數量或已導出，不能移除此列；可以直接改名"
                                    >
                                        {statusParts.join('・')} ★
                                    </span>
                                )}
                                {isEditing && row.skuId === undefined && (
                                    <span className="shrink-0 text-[10px] font-bold bg-emerald-50 text-emerald-700 px-1.5 py-0.5 rounded">
                                        新
                                    </span>
                                )}
                                {showRemoveBtn && (
                                    <button
                                        type="button"
                                        onClick={() => removeRow(row)}
                                        disabled={!!row.locked}
                                        title={
                                            row.locked
                                                ? '這個款式已經在露天上架或有設定上架數量，不能移除。如果導出後其實沒有上傳到露天，可以到露天導出頁清除導出標記。'
                                                : value.length === 1
                                                  ? '清空名稱（回到只有一種）'
                                                  : '移除這個款式'
                                        }
                                        aria-label={value.length === 1 ? '清空款式名稱' : `移除款式 ${row.name || idx + 1}`}
                                        className="shrink-0 w-7 h-7 rounded-lg border border-slate-200 bg-white text-gray-500 hover:text-red-600 hover:border-red-200 font-bold text-xs flex items-center justify-center disabled:opacity-30 disabled:hover:text-gray-500"
                                    >
                                        ✕
                                    </button>
                                )}
                            </div>
                            {exportedRenamed && (
                                <p className="text-[11px] text-amber-700 pl-1">
                                    ⚠️ 露天上已經刊登的標題和料號不會跟著改。
                                </p>
                            )}
                        </div>
                    )
                })}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
                <button
                    type="button"
                    onClick={addEmptyRow}
                    disabled={value.length >= MAX_ROWS}
                    className="text-xs px-2.5 py-1 rounded-lg border border-slate-300 bg-white text-slate-700 font-bold hover:bg-slate-50 disabled:opacity-40"
                >
                    ＋ 新增款式
                </button>
                {quickOptions.length > 0 && (
                    <>
                        <span className="text-[11px] text-gray-400 ml-1">快選：</span>
                        {quickOptions.map((opt) => (
                            <button
                                key={opt}
                                type="button"
                                onClick={() => pickQuick(opt)}
                                className="text-xs px-2.5 py-1 rounded-full border border-slate-300 bg-slate-50 text-slate-700 hover:bg-slate-100"
                            >
                                ＋{opt}
                            </button>
                        ))}
                    </>
                )}
            </div>

            {error && <p className="text-[11px] text-amber-700">{error}</p>}

            {showPreview && !('error' in validation) && (
                <p className="text-[11px] text-gray-600 bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 leading-relaxed">
                    <strong>
                        {isEditing ? `共 ${validation.rows.length} 筆品項：` : `將建立 ${validation.rows.length} 筆品項：`}
                    </strong>
                    {validation.rows.map((r) => `${baseName} ${r.rarity}`).join('／')}
                </p>
            )}
        </div>
    )
}
