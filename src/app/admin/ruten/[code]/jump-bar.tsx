import { useEffect, useRef, useState, type RefObject } from 'react'
import { cardNameMatches } from '@/lib/display-name'
import type { RutenItem } from '@/lib/ruten'

// 匯出預覽上方固定的搜尋列：輸入卡號後幾碼或卡名，跳到該卡並選取露天價欄
// 品項列要有 id="ruten-row-{skuId}"，露天價欄要有 id="ruten-price-{skuId}"
// 手機點價格欄時，捲到不被頁首、搜尋列或鍵盤遮住的位置（keepInputVisible）

// layoutKey：頁面內容變了（例如資料載入完成）要重新量頁首高度
export function useJumpToItem(layoutKey: unknown) {
    const [jumpTo, setJumpTo] = useState<{ skuId: number; seq: number } | null>(null)
    const [highlight, setHighlight] = useState<number | null>(null)
    const [headerHeight, setHeaderHeight] = useState(0)
    const jumpSeq = useRef(0)
    const barRef = useRef<HTMLDivElement>(null)

    // 量頁首高度，讓搜尋列貼在頁首下方
    useEffect(() => {
        const header = document.querySelector('header')
        if (!header) return
        const measure = () => setHeaderHeight(header.getBoundingClientRect().height)
        measure()
        const ro = new ResizeObserver(measure)
        ro.observe(header)
        return () => ro.disconnect()
    }, [layoutKey])

    // 跳到該卡：捲到搜尋列正下方，選取露天價欄
    useEffect(() => {
        if (!jumpTo) return
        const row = document.getElementById(`ruten-row-${jumpTo.skuId}`)
        const input = document.getElementById(`ruten-price-${jumpTo.skuId}`) as HTMLInputElement | null
        if (!row) return
        const header = document.querySelector('header')?.getBoundingClientRect().height ?? 0
        const bar = barRef.current?.offsetHeight ?? 0
        window.scrollTo({ top: window.scrollY + row.getBoundingClientRect().top - header - bar - 8, behavior: 'smooth' })
        input?.focus({ preventScroll: true })
        input?.select()
        const timer = setTimeout(() => setHighlight((h) => (h === jumpTo.skuId ? null : h)), 2000)
        return () => clearTimeout(timer)
    }, [jumpTo])

    const jumpToItem = (skuId: number) => {
        setHighlight(skuId)
        jumpSeq.current += 1
        setJumpTo({ skuId, seq: jumpSeq.current })
    }

    // 讓聚焦的輸入格出現在「固定搜尋列下方、鍵盤上方」：等鍵盤彈出、畫面縮小後再量
    const keepInputVisible = (el: HTMLElement) => {
        setTimeout(() => {
            const rect = el.getBoundingClientRect()
            const header = document.querySelector('header')?.getBoundingClientRect().height ?? 0
            const bar = barRef.current?.offsetHeight ?? 0
            const minTop = header + bar + 8
            const maxBottom = (window.visualViewport?.height ?? window.innerHeight) - 8
            if (rect.top < minTop) window.scrollBy({ top: rect.top - minTop, behavior: 'smooth' })
            else if (rect.bottom > maxBottom) window.scrollBy({ top: rect.bottom - maxBottom, behavior: 'smooth' })
        }, 300)
    }

    return { barRef, headerHeight, highlight, jumpToItem, keepInputVisible }
}

// 依符合程度排序：卡號完全相同 → 卡號結尾相同（例：015）→ 卡號包含 → 卡名包含
function rankItems(items: RutenItem[], query: string) {
    const kw = query.trim().toLowerCase()
    if (!kw) return []
    const num = (i: RutenItem) => i.cardNumber.toLowerCase()
    const seen = new Set<number>()
    return [
        items.filter((i) => num(i) === kw),
        items.filter((i) => num(i).endsWith(kw)),
        items.filter((i) => num(i).includes(kw)),
        items.filter((i) => cardNameMatches(i, kw)),
    ]
        .flat()
        .filter((i) => !seen.has(i.skuId) && seen.add(i.skuId))
}

export default function JumpBar({
    items,
    barRef,
    top,
    onJump,
}: {
    items: RutenItem[]
    barRef: RefObject<HTMLDivElement | null>
    top: number
    onJump: (skuId: number) => void
}) {
    const [query, setQuery] = useState('')
    const [showSuggest, setShowSuggest] = useState(false)
    const suggestions = rankItems(items, query).slice(0, 5)
    const jump = (i: RutenItem) => {
        setShowSuggest(false)
        onJump(i.skuId)
    }

    return (
        <div ref={barRef} className="sticky z-[5] bg-white border-y px-4 py-2 space-y-2" style={{ top }}>
            <input
                value={query}
                onChange={(e) => {
                    setQuery(e.target.value)
                    setShowSuggest(true)
                }}
                onFocus={() => query.trim() && setShowSuggest(true)}
                onKeyDown={(e) => {
                    if (e.key === 'Enter' && suggestions[0]) jump(suggestions[0])
                    if (e.key === 'Escape') setShowSuggest(false)
                }}
                placeholder="跳到卡號（例：015）或卡名"
                aria-label="輸入卡號或卡名跳到該卡"
                enterKeyHint="go"
                className="w-full text-sm border rounded-lg px-3 py-1.5 bg-gray-50"
            />
            {showSuggest && query.trim() && (
                <div className="border rounded-lg divide-y text-xs">
                    {suggestions.length === 0 ? (
                        <p className="px-3 py-2 text-gray-400">找不到符合的剩卡</p>
                    ) : (
                        suggestions.map((i) => (
                            <button
                                key={i.skuId}
                                onClick={() => jump(i)}
                                className="w-full flex items-center gap-2 px-3 py-2 text-left hover:bg-slate-50"
                            >
                                <span className="text-gray-400 w-24 shrink-0 truncate">{i.cardNumber}</span>
                                <span className="shrink-0 bg-slate-100 px-1.5 rounded">{i.rarity}</span>
                                <span className="flex-1 min-w-0 truncate font-bold">{i.name}</span>
                                <span className="shrink-0 text-gray-500">× {i.qty}</span>
                            </button>
                        ))
                    )}
                </div>
            )}
        </div>
    )
}
