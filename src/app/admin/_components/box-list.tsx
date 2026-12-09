'use client'

import Link from 'next/link'
import { useEffect, useState, type ReactNode } from 'react'
import { BOX_TABS, boxChips, categoriesOf, groupByYear, inTab, matchBox, pushRecent, type BoxTab, type SaleSummary } from '@/lib/box/box-sales'
import type { WikiPack } from '@/lib/box/wiki-search'

// 卡盒清單（後台首頁的「切換」、卡盒功能頁頁首的切換卡盒共用），型錄多了也不用打字：
// - 最近用過：最近選過的 5 盒（存在這台瀏覽器），一鍵切回
// - 分頁：有在賣（至少一個進行中的販售，預設）／沒在賣／全部型錄（規則見 lib/box/box-sales）
// - 依發售年份分段、新到舊；一個分頁先列 30 盒，其餘按「顯示更多」
// - 型錄有兩種以上分類時才出現分類篩選
// - 搜尋代號或名稱：打字時三個分頁一起搜；型錄沒有符合的，可以到 wiki 找（只有管理員、要按「到 wiki 找」或 Enter，不會邊打邊查）
// - 每盒標出所有進行中販售的狀態與待審核退卡

export type BoxSummary = {
    code: string
    name: string
    category: string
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
    toolbar,
    wiki = false,
    listClassName = 'max-h-96',
}: {
    boxes: BoxSummary[]
    value: string
    onSelect: (code: string) => void
    autoFocus?: boolean
    toolbar?: ReactNode // 搜尋框右邊的按鈕（後台首頁的「＋ 加入型錄」）
    wiki?: boolean // 型錄沒有時可以到 wiki 找（管理員）
    listClassName?: string
}) {
    const [query, setQuery] = useState('')
    const [tab, setTab] = useState<BoxTab>('SELLING')
    const [category, setCategory] = useState<string | null>(null)
    const [limit, setLimit] = useState(PAGE)
    const [recent, setRecent] = useState<string[]>([])
    const [packs, setPacks] = useState<{ query: string; list: WikiPack[] } | null>(null)
    const [searchingWiki, setSearchingWiki] = useState(false)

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
    const shown = boxes.filter(
        (b) => (searching ? matchBox(b, query) : inTab(b, tab)) && (category === null || b.category === category)
    )
    const groups = groupByYear(shown)
    // 顯示更多：依年份分段後，只畫前 limit 盒
    const visible = takeGroups(groups, limit)
    const hidden = shown.length - Math.min(shown.length, limit)

    const searchWiki = async () => {
        const q = query.trim()
        if (!wiki || !q || searchingWiki) return
        setSearchingWiki(true)
        try {
            const data = await fetch('/api/admin/import/wiki-search', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ query: q }),
            }).then((r) => r.json())
            setPacks({ query: q, list: data.success ? data.packs : [] })
        } catch (e) {
            console.error(e)
            setPacks({ query: q, list: [] })
        } finally {
            setSearchingWiki(false)
        }
    }
    const wikiShown = packs && packs.query === query.trim() ? packs.list : null

    return (
        <div className="space-y-2.5">
            <div className="flex items-center gap-2">
                <input
                    type="search"
                    value={query}
                    onChange={(e) => {
                        setQuery(e.target.value)
                        setLimit(PAGE)
                    }}
                    onKeyDown={(e) => {
                        if (e.key === 'Enter' && !e.nativeEvent.isComposing && shown.length === 0) searchWiki()
                    }}
                    placeholder="搜尋代號或名稱（也可以直接點下面）"
                    aria-label="搜尋卡盒"
                    autoFocus={autoFocus}
                    className="flex-1 min-w-0 text-sm border rounded-lg px-3 py-2 bg-gray-50"
                />
                {toolbar}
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
                        const n = boxes.filter((b) => inTab(b, t.key) && (category === null || b.category === category)).length
                        const returns = t.key === 'SELLING' ? boxes.filter((b) => inTab(b, 'SELLING')).reduce((s, b) => s + b.pendingReturns, 0) : 0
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
                                className={`flex-1 text-xs py-2 rounded-md ${tab === t.key ? 'bg-white shadow-sm font-bold text-slate-800' : 'text-slate-600'}`}
                            >
                                {t.label}（{n}）{returns > 0 && <span className="text-amber-700 font-bold">・退卡 {returns}</span>}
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
                            {c ?? '全部分類'}
                        </button>
                    ))}
                </div>
            )}

            <div className={`overflow-y-auto border rounded-lg bg-white ${listClassName}`}>
                {visible.map((g) => (
                    <div key={g.year}>
                        <p className="px-3 py-1 text-[11px] font-bold text-slate-500 bg-slate-50 sticky top-0 z-[1]">{g.year}</p>
                        <ul role="listbox" aria-label={`${g.year} 年發售`} className="divide-y">
                            {g.boxes.map((b) => {
                                const chips = boxChips(b)
                                const selected = b.code === value
                                return (
                                    <li key={b.code} role="option" aria-selected={selected}>
                                        <button
                                            type="button"
                                            onClick={() => pick(b.code)}
                                            className={`w-full flex gap-2.5 px-3 py-2 text-left ${selected ? 'bg-slate-100' : 'hover:bg-slate-50'}`}
                                        >
                                            <span aria-hidden className={`shrink-0 w-1.5 self-stretch rounded-full ${chips[0].stripe}`} />
                                            <span className="flex-1 min-w-0">
                                                <span className="flex flex-wrap items-center gap-1.5">
                                                    <span className={`text-sm ${selected ? 'font-black' : 'font-bold'} text-slate-800`}>{b.code}</span>
                                                    {chips.map((c, i) => (
                                                        <span key={i} className={`${c.className} text-[10px] font-semibold px-1.5 py-0.5 rounded`}>
                                                            {c.label}
                                                        </span>
                                                    ))}
                                                    {b.pendingReturns > 0 && <span className="text-[10px] font-bold text-amber-700">退卡 {b.pendingReturns}</span>}
                                                    {selected && <span className="ml-auto text-[10px] font-bold text-slate-500">目前選擇</span>}
                                                </span>
                                                <span className="block text-xs text-gray-500 scroll-line">{b.name}</span>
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
                        {searching ? '型錄裡沒有符合的卡盒' : tab === 'SELLING' ? '目前沒有在賣的卡盒，到「沒在賣」或「全部型錄」選一盒來賣' : '沒有卡盒'}
                    </p>
                )}
            </div>

            {/* 型錄沒有：到 wiki 找（加入型錄） */}
            {wiki && searching && shown.length === 0 && (
                <div className="border rounded-lg bg-white p-3 space-y-2">
                    {wikiShown === null ? (
                        <button
                            type="button"
                            onClick={searchWiki}
                            disabled={searchingWiki}
                            className="w-full text-xs font-bold py-2 rounded-lg border border-slate-300 hover:bg-slate-50 disabled:opacity-50"
                        >
                            {searchingWiki ? '搜尋 wiki 中...' : `到 wiki 找「${query.trim()}」（遊戲王）`}
                        </button>
                    ) : wikiShown.length === 0 ? (
                        <p className="text-xs text-gray-500">wiki 也找不到，可以換卡盒英文 / 日文名稱，或手動加入型錄。</p>
                    ) : (
                        <>
                            <p className="text-[11px] font-bold text-slate-500">型錄還沒有（從 wiki 找到）</p>
                            <ul className="divide-y">
                                {wikiShown.map((p) => (
                                    <li key={p.url} className="flex items-center gap-2 py-2">
                                        <span className="flex-1 min-w-0 text-xs">{p.title}</span>
                                        <Link
                                            href={`/admin/boxes/new?wiki=${encodeURIComponent(p.url)}&title=${encodeURIComponent(p.title)}`}
                                            className="shrink-0 text-xs font-bold bg-slate-800 text-white px-3 py-2 rounded-lg"
                                        >
                                            加入型錄
                                        </Link>
                                    </li>
                                ))}
                            </ul>
                        </>
                    )}
                    <Link href="/admin/boxes/new" className="block text-center text-xs text-emerald-700 underline py-1">
                        手動加入型錄（其他卡牌、周邊）
                    </Link>
                </div>
            )}
        </div>
    )
}
