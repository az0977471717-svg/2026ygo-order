import { useState, type RefObject } from 'react'
import type { RutenItem } from '@/lib/ruten/ruten'
import { rankByQuery } from '@/app/admin/_components/use-jump-to-row'

// 匯出預覽上方固定的搜尋列：輸入卡號後幾碼或卡名，跳到該卡並選取露天價欄
// 捲動與標亮由上層的 useJumpToRow 處理（品項列 id="ruten-row-{skuId}"，露天價欄 id="ruten-price-{skuId}"）

export default function JumpBar({
    items,
    barRef,
    top,
    onJump,
    itemMode = false,
    children,
}: {
    items: RutenItem[]
    barRef: RefObject<HTMLDivElement | null>
    top: number
    onJump: (skuId: number) => void
    itemMode?: boolean
    // 固定列下方的提示（例：還有幾項沒露天價）
    children?: React.ReactNode
}) {
    const [query, setQuery] = useState('')
    const [showSuggest, setShowSuggest] = useState(false)
    const suggestions = rankByQuery(items, query).slice(0, 5)
    const jump = (i: RutenItem) => {
        setShowSuggest(false)
        onJump(i.skuId)
    }

    return (
        <div ref={barRef} className="sticky z-[5] bg-white border-y px-4 py-2 space-y-2 typing-static" style={{ top: `var(--admin-header-h, ${top}px)` }}>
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
                placeholder={itemMode ? '跳到編號或商品名稱' : '跳到卡號（例：015）或卡名'}
                aria-label={itemMode ? '輸入編號或商品名稱跳到該商品' : '輸入卡號或卡名跳到該卡'}
                enterKeyHint="go"
                className="w-full text-sm border rounded-lg px-3 py-1.5 bg-gray-50"
            />
            {showSuggest && query.trim() && (
                <div className="border rounded-lg divide-y text-xs">
                    {suggestions.length === 0 ? (
                        <p className="px-3 py-2 text-gray-400">{itemMode ? '找不到符合的商品' : '找不到符合的庫存'}</p>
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
            {children}
        </div>
    )
}
