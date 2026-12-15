import { useState, type ReactNode, type RefObject } from 'react'
import { MAX_PRICE } from '@/lib/order/bill'
import type { SkuBox, SkuRow } from '@/app/admin/_components/sku-rows'
import { rankByQuery } from '@/app/admin/_components/use-jump-to-row'

// 定價頁固定在頁首下方的面板（捲到哪裡都能用）：
// - 跳到卡號：輸入卡號（可只打後幾碼）或卡名，即時列出最多 5 個符合的品項，Enter / 前往跳到最符合的
// - 品項少（≤ 5）的稀有度有快捷鈕，點了列出那幾張卡
// - 跳到的品項直接在面板裡改價（面板在畫面最上方，手機鍵盤彈出也不會蓋住）；和下方那一列是同一份草稿
// - 批量定價（batch，定版後不傳）放在面板最下方、可收合；跳到品項時自動收起，讓面板變矮
// 無人訂購的品項也要搜得到：聚焦搜尋框、按前往、點稀有度快捷時先載入（ensureEmptyRows）

const RARE_LIMIT = 5

export default function PriceSearchPanel({
    box,
    demandRows,
    emptyRows,
    emptyStatus = 'idle',
    barRef,
    top,
    inputValue,
    isChanged,
    priceLocked,
    readOnly = false,
    onDraft,
    ensureEmptyRows,
    onJump,
    batch,
}: {
    box: SkuBox
    demandRows: SkuRow[]
    emptyRows: SkuRow[] | null
    emptyStatus?: 'idle' | 'loading' | 'error' | 'loaded'
    barRef: RefObject<HTMLDivElement | null>
    top: number
    inputValue: (r: SkuRow) => string
    isChanged: (skuId: number) => boolean
    priceLocked: (r: SkuRow) => boolean
    readOnly?: boolean // 助手：只看價格，不能改（只有管理員能定價）
    onDraft: (skuId: number, value: string) => void
    ensureEmptyRows: () => Promise<SkuRow[]>
    onJump: (row: SkuRow) => void
    batch: ReactNode | null
}) {
    const [query, setQuery] = useState('')
    const [msg, setMsg] = useState('')
    const [showSuggest, setShowSuggest] = useState(false)
    const [rarityPick, setRarityPick] = useState<string | null>(null)
    const [showBatch, setShowBatch] = useState(false)
    // 跳到的品項：在面板裡顯示價格輸入框
    const [panelSku, setPanelSku] = useState<number | null>(null)

    const allRows = [...demandRows, ...(emptyRows ?? [])]
    const suggestions = rankByQuery(allRows, query).slice(0, 5)
    const rareRarities = box.rarities.filter((r) => (box.rarityCounts[r] ?? 0) > 0 && box.rarityCounts[r] <= RARE_LIMIT)
    const panelRow = panelSku === null ? null : (allRows.find((r) => r.skuId === panelSku) ?? null)
    const pickRows = rarityPick
        ? allRows.filter((r) => r.rarity === rarityPick).sort((a, b) => a.cardNumber.localeCompare(b.cardNumber) || a.skuId - b.skuId)
        : []

    const jumpToRow = (target: SkuRow) => {
        setMsg('')
        setPanelSku(target.skuId)
        // 收起建議清單、稀有度清單與批量定價，讓固定面板變矮，目標那一列才看得到
        setShowSuggest(false)
        setRarityPick(null)
        setShowBatch(false)
        onJump(target)
    }

    // Enter / 前往：跳到最符合的品項
    const handleJump = async () => {
        if (!query.trim()) return
        const empty = await ensureEmptyRows()
        const target = rankByQuery([...demandRows, ...empty], query)[0]
        if (!target) {
            setMsg('找不到符合的卡號或卡名')
            return
        }
        jumpToRow(target)
    }

    // 稀有度快捷：再點一次收起
    const pickRarity = async (rarity: string) => {
        if (rarityPick === rarity) {
            setRarityPick(null)
            return
        }
        await ensureEmptyRows()
        setShowSuggest(false)
        setRarityPick(rarity)
    }

    const priceText = (r: SkuRow) => (inputValue(r) === '' ? '未定價' : `$${inputValue(r)}`)

    return (
        <div
            ref={barRef}
            className="sticky z-[5] bg-gray-100 -mx-4 px-4 py-2 overflow-y-auto typing-static"
            style={{ top: `var(--admin-header-h, ${top}px)`, maxHeight: `calc(100dvh - var(--admin-header-h, ${top}px) - 24px)` }}
        >
            <div className="bg-white rounded-xl shadow-sm p-2 space-y-2">
                <div className="flex items-center gap-2">
                    <input
                        value={query}
                        onChange={(e) => {
                            setQuery(e.target.value)
                            setMsg('')
                            setPanelSku(null)
                            setShowSuggest(true)
                            setRarityPick(null)
                        }}
                        onFocus={() => {
                            ensureEmptyRows()
                            if (query.trim()) setShowSuggest(true)
                        }}
                        onKeyDown={(e) => {
                            if (e.key === 'Enter') handleJump()
                            if (e.key === 'Escape') setShowSuggest(false)
                        }}
                        placeholder="跳到卡號（例：015）或卡名"
                        aria-label="輸入卡號或卡名跳到該品項"
                        enterKeyHint="go"
                        className="flex-1 min-w-0 text-sm border rounded-lg px-3 py-1.5 bg-gray-50"
                    />
                    <button
                        onClick={handleJump}
                        disabled={!query.trim()}
                        className="shrink-0 bg-slate-800 text-white px-4 py-1.5 rounded-lg font-bold text-sm disabled:opacity-40"
                    >
                        前往
                    </button>
                </div>

                {/* 輸入時的建議清單（最多 5 筆） */}
                {showSuggest && query.trim() && (
                    <div className="border rounded-lg divide-y text-xs">
                        {suggestions.length === 0 ? (
                            <p className="px-3 py-2 text-gray-400">找不到符合的卡號或卡名</p>
                        ) : (
                            suggestions.map((r) => (
                                <button
                                    key={r.skuId}
                                    onClick={() => jumpToRow(r)}
                                    className="w-full flex items-center gap-2 px-3 py-2 text-left hover:bg-slate-50"
                                >
                                    <span className="text-gray-400 w-24 shrink-0 truncate">{r.cardNumber}</span>
                                    <span className="flex-1 min-w-0 truncate font-bold">{r.name}</span>
                                    <span className="shrink-0 bg-slate-100 px-1.5 rounded">{r.rarity}</span>
                                    <span className="shrink-0 w-14 text-right text-gray-500">{priceText(r)}</span>
                                </button>
                            ))
                        )}
                    </div>
                )}

                {/* 品項少的稀有度快捷鈕：點了列出那幾張卡 */}
                {rareRarities.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5 text-xs">
                        <span className="text-gray-400">快速找：</span>
                        {rareRarities.map((rarity) => (
                            <button
                                key={rarity}
                                onClick={() => pickRarity(rarity)}
                                aria-pressed={rarityPick === rarity}
                                className={`font-bold px-2 py-0.5 rounded-full border ${
                                    rarityPick === rarity ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-white text-indigo-700 border-indigo-200'
                                }`}
                            >
                                {rarity}
                                <span className="font-normal opacity-70"> {box.rarityCounts[rarity]}</span>
                            </button>
                        ))}
                    </div>
                )}
                {rarityPick && (
                    <div className="border border-indigo-100 rounded-lg divide-y text-xs">
                        {pickRows.length === 0 ? (
                            <p className="px-3 py-2 text-gray-400">
                                {emptyStatus === 'error'
                                    ? '無人訂購品項載入失敗，請重試。'
                                    : emptyRows === null && box.emptyCount > 0
                                      ? '載入中...'
                                      : '這個稀有度目前沒有可顯示的品項。'}
                            </p>
                        ) : (
                            pickRows.map((r) => (
                                <button
                                    key={r.skuId}
                                    onClick={() => jumpToRow(r)}
                                    className="w-full flex items-center gap-2 px-3 py-2 text-left hover:bg-indigo-50"
                                >
                                    <span className="text-gray-400 w-24 shrink-0 truncate">{r.cardNumber}</span>
                                    <span className="flex-1 min-w-0 truncate font-bold">{r.name}</span>
                                    <span className="shrink-0 w-14 text-right text-gray-500">{priceText(r)}</span>
                                </button>
                            ))
                        )}
                    </div>
                )}

                {msg && <p className="text-[11px] text-red-600 px-1 truncate">{msg}</p>}

                {/* 跳到的品項：直接在面板裡改價（和下方那一列是同一份草稿） */}
                {panelRow && (
                    <div className="flex items-center gap-2 bg-yellow-50 border border-yellow-300 rounded-lg px-2 py-1.5">
                        <span className="flex-1 min-w-0 text-xs">
                            <span className="text-gray-400 mr-1">{panelRow.cardNumber}</span>
                            <span className="font-bold">{panelRow.name}</span>
                            <span className="ml-1 bg-slate-100 px-1 rounded">{panelRow.rarity}</span>
                        </span>
                        {readOnly ? (
                            <span className="shrink-0 text-xs text-gray-500">{inputValue(panelRow) ? '$' + inputValue(panelRow) : '未定價'}</span>
                        ) : priceLocked(panelRow) ? (
                            <span className="shrink-0 text-xs text-gray-500">${inputValue(panelRow)}・已定版，請按該列「改價」</span>
                        ) : (
                            <>
                                <span className="text-gray-400 text-sm">$</span>
                                <input
                                    id="panel-price"
                                    type="number"
                                    inputMode="numeric"
                                    enterKeyHint="done"
                                    min={0}
                                    max={MAX_PRICE}
                                    value={inputValue(panelRow)}
                                    onChange={(e) => onDraft(panelRow.skuId, e.target.value)}
                                    onKeyDown={(e) => {
                                        if (e.key === 'Enter') e.currentTarget.blur()
                                    }}
                                    placeholder="未定價"
                                    aria-label={`${panelRow.cardNumber} ${panelRow.rarity} 單價`}
                                    className={`w-24 text-right text-sm border rounded-lg px-2 py-1 ${
                                        isChanged(panelRow.skuId) ? 'bg-amber-50 border-amber-300' : 'bg-white'
                                    }`}
                                />
                            </>
                        )}
                        <button onClick={() => setPanelSku(null)} className="shrink-0 text-gray-400 px-1" aria-label="關閉">
                            ✕
                        </button>
                    </div>
                )}

                {/* 批量定價（定版後不顯示，可收合） */}
                {batch && (
                    <div className="border-t pt-2 space-y-3">
                        <button
                            onClick={() => setShowBatch((v) => !v)}
                            aria-expanded={showBatch}
                            className="w-full flex justify-between text-sm font-bold text-slate-700 px-1"
                        >
                            <span>⚡ 批量定價</span>
                            <span className="text-xs font-normal text-gray-400">{showBatch ? '收合 ▲' : '展開 ▼'}</span>
                        </button>
                        {/* 收合時只隱藏、不卸載：選好的稀有度與價格保留 */}
                        <div hidden={!showBatch}>{batch}</div>
                    </div>
                )}
            </div>
        </div>
    )
}
