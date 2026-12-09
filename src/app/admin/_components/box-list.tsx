'use client'

import { useState, type ReactNode } from 'react'
import { getBoxStatusBadge } from '@/lib/box/box-status'
import { BOX_GROUPS, boxGroup, filterBoxes, type BoxGroup } from '@/lib/box/box-identity'

// 卡盒清單（後台首頁選卡盒、卡盒功能頁頁首的切換卡盒共用）
// - 上方搜尋代號或名稱
// - 分成進行中 / 已結束 / 已封存（規則見 lib/box/box-identity）；進行中預設展開，其他收起
//   選中的卡盒所在的組、有待審核退卡的組、搜尋中的結果一律展開（使用者手動收起的除外）
// - 待審核的退卡標在每一盒和組別標題上（後台首頁不另外列退卡提醒）
// - 每盒左邊的色條是狀態色（跟狀態標籤、卡盒功能頁頁首的「目前卡盒」同一套顏色）

export type BoxSummary = {
    code: string
    name: string
    kind: string | null // PREORDER 開團、STOCK 直接上露天；還沒有販售時 null
    status: string
    openAt: string | null // 直接上露天的販售沒有開放 / 截單時間
    closeAt: string | null
    allocatedAt: string | null
    leftoverClosedAt: string | null
    pendingReturns: number
    hasSale: boolean // false：只有型錄（選卡盒精靈做到一半）
}

export default function BoxList({
    boxes,
    value,
    onSelect,
    autoFocus,
    toolbar,
    listClassName = 'max-h-80',
}: {
    boxes: BoxSummary[]
    value: string
    onSelect: (code: string) => void
    autoFocus?: boolean
    toolbar?: ReactNode // 搜尋框右邊的按鈕（後台首頁的「＋ 新增」）
    listClassName?: string
}) {
    const [query, setQuery] = useState('')
    // 使用者手動展開 / 收起過的組；沒動過的依預設
    const [toggled, setToggled] = useState<Partial<Record<BoxGroup, boolean>>>({})
    const searching = query.trim() !== ''
    const shown = filterBoxes(boxes, query)
    const selectedGroup = boxes.find((b) => b.code === value)

    return (
        <div className="space-y-2">
            <div className="flex items-center gap-2">
                <input
                    type="search"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="搜尋代號或名稱"
                    aria-label="搜尋卡盒"
                    autoFocus={autoFocus}
                    className="flex-1 min-w-0 text-sm border rounded-lg px-3 py-1.5 bg-gray-50"
                />
                {toolbar}
            </div>
            <div className={`overflow-y-auto border rounded-lg divide-y bg-white ${listClassName}`}>
                {BOX_GROUPS.map((g) => {
                    const items = shown.filter((b) => boxGroup(b) === g.key)
                    if (items.length === 0) return null
                    const returns = items.reduce((sum, b) => sum + b.pendingReturns, 0)
                    const open =
                        searching ||
                        (toggled[g.key] ?? (g.defaultOpen || returns > 0 || (!!selectedGroup && boxGroup(selectedGroup) === g.key)))
                    return (
                        <div key={g.key}>
                            <button
                                type="button"
                                onClick={() => setToggled((t) => ({ ...t, [g.key]: !open }))}
                                disabled={searching}
                                aria-expanded={open}
                                className="w-full flex items-center justify-between px-3 py-1.5 text-xs font-bold text-slate-500 bg-slate-50 sticky top-0 z-[1]"
                            >
                                <span>
                                    {g.label}（{items.length}）
                                    {returns > 0 && <span className="ml-1.5 text-amber-700">・退卡 {returns}</span>}
                                </span>
                                {!searching && <span className={`transition-transform ${open ? 'rotate-180' : ''}`}>▼</span>}
                            </button>
                            {open && (
                                <ul role="listbox" aria-label={g.label} className="divide-y">
                                    {items.map((b) => {
                                        const badge = getBoxStatusBadge(b, undefined, { forAdmin: true })
                                        const selected = b.code === value
                                        return (
                                            <li key={b.code} role="option" aria-selected={selected}>
                                                <button
                                                    type="button"
                                                    onClick={() => onSelect(b.code)}
                                                    className={`w-full flex gap-2.5 px-3 py-2 text-left ${
                                                        selected ? 'bg-slate-100' : 'hover:bg-slate-50'
                                                    }`}
                                                >
                                                    <span aria-hidden className={`shrink-0 w-1.5 self-stretch rounded-full ${badge.stripe}`} />
                                                    <span className="flex-1 min-w-0">
                                                        <span className="flex items-center gap-2">
                                                            <span className={`text-sm ${selected ? 'font-black' : 'font-bold'} text-slate-800`}>{b.code}</span>
                                                            <span className={`${badge.className} text-[10px] font-semibold px-1.5 py-0.5 rounded`}>
                                                                {badge.label}
                                                            </span>
                                                            {b.pendingReturns > 0 && (
                                                                <span className="text-[10px] font-bold text-amber-700">退卡 {b.pendingReturns}</span>
                                                            )}
                                                            {selected && <span className="ml-auto text-[10px] font-bold text-slate-500">目前選擇</span>}
                                                        </span>
                                                        <span className="block text-xs text-gray-500 scroll-line">{b.name}</span>
                                                    </span>
                                                </button>
                                            </li>
                                        )
                                    })}
                                </ul>
                            )}
                        </div>
                    )
                })}
                {shown.length === 0 && <p className="px-3 py-4 text-xs text-gray-400 text-center">找不到符合的卡盒</p>}
            </div>
        </div>
    )
}
