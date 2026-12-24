'use client'

import Link from 'next/link'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { BOX_TABS, ITEM_GROUP_LABEL, boxChips, categoriesOf, groupByYear, inTab, matchBox, matchesCategory, pushRecent, type BoxStock, type BoxTab, type SaleSummary } from '@/lib/box/box-sales'
import { CodeTag } from '@/app/_components/code-tag'
import { categoryLabel, isItemMode } from '@/lib/box/category'

// 卡盒清單（後台首頁的「切換」、卡盒功能頁頁首的切換卡盒共用），型錄多了也不用打字：
// - 最近用過：最近選過的 5 盒（存在這台瀏覽器），一鍵切回
// - 分頁：販賣中（群友或露天買得到，預設）／準備中（其他全部）（規則見 lib/box/box-sales）
// - 依發售年份分段、新到舊；一個分頁先列 30 盒，其餘按「顯示更多」
// - 型錄有兩種以上分類時才出現分類篩選
// - 搜尋代號或名稱：打字時兩個分頁一起搜
// - 每盒標出所有進行中販售的狀態；待審核退卡另起一行放在名稱下面
// - canAdd（管理員、後台首頁）：清單最下面「沒找到要賣的卡盒？＋ 新增型錄」，帶著搜尋的字進加入型錄精靈

export type BoxSummary = {
    code: string
    name: string
    mode: string
    category: string
    cardCount?: number
    releaseDate: string
    sales: SaleSummary[]
    // 單卡預購的狀態與時間（沒有單卡預購時 kind = null、status = 'NONE'），見 lib/box/admin-boxes
    kind: string | null
    status: string
    openAt: string | null
    closeAt: string | null
    allocatedAt: string | null
    leftoverClosedAt: string | null
    pendingReturns: number
    stock?: BoxStock // 庫存合計（在露天、已賣、手上現貨）
}

const PAGE = 30

// 分段後只留前 n 盒（空的段落拿掉）
function takeGroups<T>(groups: { year: string; boxes: T[] }[], n: number) {
    const out: { year: string; boxes: T[] }[] = []
    let left = n
    for (const g of groups) {
        if (left <= 0) break
        out.push({ year: g.year, boxes: g.boxes.slice(0, left) })
        left -= g.boxes.length
    }
    return out
}
const RECENT_KEY = 'admin-recent-boxes'

function readRecent(): string[] {
    try {
        const v = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]')
        return Array.isArray(v) ? v.filter((c): c is string => typeof c === 'string') : []
    } catch {
        return []
    }
}

// 選了卡盒就記到「最近用過」（後台首頁直接選、切換清單選都算）
export function rememberBox(code: string) {
    try {
        localStorage.setItem(RECENT_KEY, JSON.stringify(pushRecent(readRecent(), code)))
    } catch {
        // 無痕模式等存不了就算了
    }
}

export default function BoxList({
    boxes,
    value,
    onSelect,
    autoFocus,
    canAdd = false,
    headerLeft,
    listClassName = 'max-h-96',
}: {
    boxes: BoxSummary[]
    value: string
    onSelect: (code: string) => void
    autoFocus?: boolean
    canAdd?: boolean // 標題右側提供「＋ 新增型錄 ▾」下拉選單（管理員）
    headerLeft?: ReactNode
    listClassName?: string
}) {
    const [query, setQuery] = useState('')
    const [tab, setTab] = useState<BoxTab>('SELLING')
    const [category, setCategory] = useState<string | null>(null)
    const [limit, setLimit] = useState(PAGE)
    const [recent, setRecent] = useState<string[]>([])
    const [addMenuOpen, setAddMenuOpen] = useState(false)
    const addMenuRef = useRef<HTMLDivElement>(null)

    useEffect(() => {
        if (!addMenuOpen) return
        const onClickOutside = (e: MouseEvent) => {
            if (addMenuRef.current && !addMenuRef.current.contains(e.target as Node)) setAddMenuOpen(false)
        }
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') setAddMenuOpen(false)
        }
        document.addEventListener('mousedown', onClickOutside)
        document.addEventListener('keydown', onKey)
        return () => {
            document.removeEventListener('mousedown', onClickOutside)
            document.removeEventListener('keydown', onKey)
        }
    }, [addMenuOpen])

    useEffect(() => {
        // localStorage 只有瀏覽器有：載入後再讀
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setRecent(readRecent().filter((c) => boxes.some((b) => b.code === c)))
    }, [boxes])

    const pick = (code: string) => {
        rememberBox(code)
        onSelect(code)
    }
    const searching = query.trim() !== ''
    const categories = categoriesOf(boxes)
    const shown = boxes.filter((b) => (searching ? matchBox(b, query) : inTab(b, tab)) && matchesCategory(b, category))
    const groups = groupByYear(shown)
    // 顯示更多：依年份分段後，只畫前 limit 盒
    const visible = takeGroups(groups, limit)
    const hidden = shown.length - Math.min(shown.length, limit)

    const qSuffix = searching ? `&q=${encodeURIComponent(query.trim())}` : ''

    return (
        <div className="space-y-2.5">
            {/* 標題列＋單一低干擾「＋ 新增型錄 ▾」入口：讓高頻搜尋與進行中卡盒留在第一眼 */}
            {(headerLeft || canAdd) && (
                <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">{headerLeft}</div>
                    {canAdd && (
                        <div ref={addMenuRef} className="relative shrink-0">
                            <button
                                type="button"
                                onClick={() => setAddMenuOpen((v) => !v)}
                                aria-expanded={addMenuOpen}
                                aria-haspopup="menu"
                                className="inline-flex items-center gap-1 border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold px-3 py-2 rounded-lg"
                            >
                                <span>＋ 新增型錄</span>
                                <span aria-hidden className={`text-[10px] transition-transform ${addMenuOpen ? 'rotate-180' : ''}`}>
                                    ▾
                                </span>
                            </button>
                            {addMenuOpen && (
                                <div
                                    role="menu"
                                    className="absolute right-0 mt-1.5 w-52 bg-white border border-slate-200 rounded-xl shadow-lg p-1.5 z-20 space-y-0.5"
                                >
                                    <Link
                                        role="menuitem"
                                        href={`/admin/boxes/new?mode=catalog${qSuffix}`}
                                        onClick={() => setAddMenuOpen(false)}
                                        className="block rounded-lg px-3 py-2 hover:bg-slate-100"
                                    >
                                        <span className="block text-xs font-bold text-slate-800">🃏 新增卡盒型錄</span>
                                        <span className="block text-[10px] text-slate-500">單卡預購、開盒配卡、整盒團</span>
                                    </Link>
                                    <Link
                                        role="menuitem"
                                        href={`/admin/boxes/new?mode=item${qSuffix}`}
                                        onClick={() => setAddMenuOpen(false)}
                                        className="block rounded-lg px-3 py-2 hover:bg-slate-100"
                                    >
                                        <span className="block text-xs font-bold text-slate-800">📦 新增周邊型錄</span>
                                        <span className="block text-[10px] text-slate-500">卡套、卡盒、備牌盒現貨與露天</span>
                                    </Link>
                                </div>
                            )}
                        </div>
                    )}
                </div>
            )}

            <div className="flex items-center gap-2">
                <input
                    type="search"
                    value={query}
                    onChange={(e) => {
                        setQuery(e.target.value)
                        setLimit(PAGE)
                    }}
                    placeholder="搜尋代號或名稱（卡盒 / 周邊）"
                    aria-label="搜尋卡盒或周邊"
                    autoFocus={autoFocus}
                    className="flex-1 min-w-0 text-sm border rounded-lg px-3 py-2 bg-gray-50"
                />
            </div>

            {!searching && recent.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[11px] font-bold text-slate-500">最近用過</span>
                    {recent.map((c) => (
                        <button
                            key={c}
                            type="button"
                            onClick={() => pick(c)}
                            aria-pressed={c === value}
                            className={`text-xs px-3 py-1.5 rounded-full border ${
                                c === value ? 'bg-slate-800 border-slate-800 text-white font-bold' : 'bg-white border-slate-300 hover:bg-slate-50'
                            }`}
                        >
                            {c}
                        </button>
                    ))}
                </div>
            )}

            {!searching && (
                <div role="tablist" aria-label="卡盒分組" className="flex bg-slate-100 rounded-lg p-0.5 gap-0.5">
                    {BOX_TABS.map((t) => {
                        const n = boxes.filter((b) => inTab(b, t.key) && matchesCategory(b, category)).length
                        const returns =
                            t.key === 'SELLING'
                                ? boxes.filter((b) => inTab(b, 'SELLING') && matchesCategory(b, category)).reduce((s, b) => s + b.pendingReturns, 0)
                                : 0
                        return (
                            <button
                                key={t.key}
                                type="button"
                                role="tab"
                                aria-selected={tab === t.key}
                                onClick={() => {
                                    setTab(t.key)
                                    setLimit(PAGE)
                                }}
                                className={`flex-1 text-xs py-2 rounded-md leading-tight ${tab === t.key ? 'bg-white shadow-sm font-bold text-slate-800' : 'text-slate-600'}`}
                            >
                                {t.label}（{n}）
                                {returns > 0 && <span className="block text-[10px] text-amber-700 font-bold">退卡待審核 {returns}</span>}
                            </button>
                        )
                    })}
                </div>
            )}

            {categories.length > 1 && (
                <div className="flex flex-wrap gap-1.5 text-xs">
                    {[null, ...categories].map((c) => (
                        <button
                            key={c ?? 'all'}
                            type="button"
                            onClick={() => setCategory(c)}
                            aria-pressed={category === c}
                            className={`px-2.5 py-1 rounded-full border ${category === c ? 'bg-slate-700 border-slate-700 text-white font-bold' : 'bg-white'}`}
                        >
                            {c ? categoryLabel(c) : '全部分類'}
                        </button>
                    ))}
                </div>
            )}

            <div className={`overflow-y-auto border rounded-lg bg-white ${listClassName}`}>
                {visible.map((g) => (
                    <div key={g.year}>
                        <p className="px-3 py-1 text-[11px] font-bold text-slate-500 bg-slate-50 sticky top-0 z-[1]">{g.year}</p>
                        <ul role="listbox" aria-label={g.year === ITEM_GROUP_LABEL ? '周邊' : `${g.year} 年發售`} className="divide-y">
                            {g.boxes.map((b) => {
                                const chips = boxChips(b)
                                const selected = b.code === value
                                // 粗體一律放名稱；卡盒代號改成小標籤（周邊的代號是系統自動給的，不顯示）
                                const item = isItemMode(b)
                                return (
                                    <li key={b.code} role="option" aria-selected={selected}>
                                        <button
                                            type="button"
                                            onClick={() => pick(b.code)}
                                            className={`w-full flex gap-2.5 px-3 py-2 text-left ${selected ? 'bg-slate-100' : 'hover:bg-slate-50'}`}
                                        >
                                            <span aria-hidden className={`shrink-0 w-1.5 self-stretch rounded-full ${chips[0].stripe}`} />
                                            <span className="flex-1 min-w-0">
                                                <span className="flex items-start gap-1.5">
                                                    <span className={`flex-1 min-w-0 text-sm ${selected ? 'font-black' : 'font-bold'} text-slate-800 [overflow-wrap:anywhere]`}>{b.name}</span>
                                                    {selected && <span className="shrink-0 text-[10px] font-bold text-slate-500 pt-0.5">目前選擇</span>}
                                                </span>
                                                <span className="flex flex-wrap items-center gap-1.5 mt-0.5">
                                                    {!item && <CodeTag code={b.code} className="text-slate-600" />}
                                                    {chips.map((c, i) => (
                                                        <span key={i} className={`${c.className} text-[10px] font-semibold px-1.5 py-0.5 rounded`}>
                                                            {c.label}
                                                        </span>
                                                    ))}
                                                </span>
                                                {b.pendingReturns > 0 && (
                                                    <span className="block text-[11px] font-bold text-amber-700">↩ 退卡待審核 {b.pendingReturns} 筆</span>
                                                )}
                                            </span>
                                        </button>
                                    </li>
                                )
                            })}
                        </ul>
                    </div>
                ))}
                {hidden > 0 && (
                    <button
                        type="button"
                        onClick={() => setLimit((n) => n + PAGE)}
                        className="w-full py-2.5 text-xs font-bold text-slate-600 border-t hover:bg-slate-50"
                    >
                        顯示更多（還有 {hidden} 盒）
                    </button>
                )}
                {shown.length === 0 && (
                    <p className="px-3 py-4 text-xs text-gray-500 text-center">
                        {searching ? '清單裡沒有符合的卡盒或周邊' : tab === 'SELLING' ? '目前沒有販賣中的卡盒或周邊，到「準備中」選一個來賣' : '沒有準備中的卡盒或周邊'}
                    </p>
                )}
            </div>
        </div>
    )
}
