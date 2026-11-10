'use client'

import { useEffect, useRef, useState } from 'react'
import { cardNameMatches } from '@/lib/display-name'
import { useParams } from 'next/navigation'
import { MAX_PRICE, formatPrice, type BillLine } from '@/lib/bill'
import AdminHeader, { adminHome } from '@/app/admin/_components/admin-header'
import { loadEmptySkus, loadSkus, type SkuResult, type SkuRow } from '@/app/admin/_components/sku-rows'
import RutenLookup from '@/app/admin/_components/ruten-lookup'

// 後台定價與費用頁
// 1. 定價：為每個品項（卡 × 稀有度）設定單價；無人訂購的品項展開才載入
//    批量定價：依稀有度一次填入價格（只填進草稿），個別要改的再自行修改，最後一起儲存
//    跳到卡號：輸入卡號（可只打後幾碼）或卡名，下方即時列出最多 5 個符合的品項；
//             品項少（≤ 5）的稀有度有快捷鈕，點了列出那幾張卡；跳過去後該品項對齊頂部並選取價格欄
//    搜尋與批量定價放在同一個固定面板，捲到哪裡都能用；批量定價可收合
//    跳到卡片後在面板裡直接改價（面板在畫面最上方，手機鍵盤彈出也不會蓋住），並自動收起批量定價讓面板變矮
//    定版：價格確定後按「定版」，玩家才能結帳；定版後不能直接改價，
//          要用每列的「改價」（填原因），已結帳的玩家若因降價多付，會自動記一筆退款到財務
// 2. 依玩家：每位玩家一行摘要（切到這個分頁才載入），點開才載入該玩家的單卡明細
//    已結帳的玩家收在下方折疊區，展開後一樣點玩家才看明細

type Player = {
    userId: string
    name: string
    checkedOutAt: string | null
    supplementQty: number
    totalQty: number
    total: number
    unpricedQty: number
}

async function loadPlayers(code: string): Promise<{ published: boolean; players: Player[] } | null> {
    try {
        const res = await fetch(`/api/admin/boxes/${encodeURIComponent(code)}/player-bills`)
        const data = await res.json()
        return data.success ? { published: data.published, players: data.players } : null
    } catch (e) {
        console.error(e)
        return null
    }
}

async function loadPlayerLines(code: string, userId: string): Promise<BillLine[] | null> {
    try {
        const res = await fetch(
            `/api/admin/boxes/${encodeURIComponent(code)}/player-bills?user=${encodeURIComponent(userId)}`
        )
        const data = await res.json()
        return data.success ? data.lines : null
    } catch (e) {
        console.error(e)
        return null
    }
}

export default function Bills() {
    const { code } = useParams<{ code: string }>()
    const [result, setResult] = useState<SkuResult | null>(null)
    const [tab, setTab] = useState<'price' | 'player'>('price')
    const [drafts, setDrafts] = useState<Record<number, string>>({})
    const [saving, setSaving] = useState(false)
    const [emptyRows, setEmptyRows] = useState<SkuRow[] | null>(null)
    const [showEmpty, setShowEmpty] = useState(false)
    // undefined = 還沒載入；null = 載入失敗
    const [playerData, setPlayerData] = useState<Awaited<ReturnType<typeof loadPlayers>> | undefined>(undefined)
    // 已展開的玩家，與已載入的明細（null = 載入失敗）
    const [expanded, setExpanded] = useState<Record<string, boolean>>({})
    const [playerLines, setPlayerLines] = useState<Record<string, BillLine[] | null>>({})
    const [showCheckedOut, setShowCheckedOut] = useState(false)
    // 批量定價：選擇的稀有度、只填未定價或覆蓋、範圍（有人訂購 / 全部品項）、價格
    const [batchRarities, setBatchRarities] = useState<string[]>([])
    const [batchOnlyUnpriced, setBatchOnlyUnpriced] = useState(true)
    const [batchAll, setBatchAll] = useState(false)
    const [batchPrice, setBatchPrice] = useState('')
    // 定版後改價：正在改價的品項
    // 定版後改價；kind：CORRECTION 修正價格（已結帳的退差價）/ MARKET 行情調整（已結帳的不退款），必選
    const [repricing, setRepricing] = useState<{ skuId: number; price: string; reason: string; kind: '' | 'CORRECTION' | 'MARKET' } | null>(null)
    const [busy, setBusy] = useState(false)
    // 跳到卡號：輸入字、要捲過去的品項、暫時標亮的品項、頁首高度（固定搜尋列放在頁首下方）
    const [jumpQuery, setJumpQuery] = useState('')
    const [jumpMsg, setJumpMsg] = useState('')
    const [showSuggest, setShowSuggest] = useState(false)
    const [rarityPick, setRarityPick] = useState<string | null>(null)
    const [showBatch, setShowBatch] = useState(false)
    // 跳到的品項：在固定面板裡顯示價格輸入框
    const [panelSku, setPanelSku] = useState<number | null>(null)
    const [jumpTo, setJumpTo] = useState<{ skuId: number; seq: number } | null>(null)
    const [highlight, setHighlight] = useState<number | null>(null)
    const [headerHeight, setHeaderHeight] = useState(0)
    const jumpSeq = useRef(0)
    const jumpBarRef = useRef<HTMLDivElement>(null)

    // 量頁首高度，讓固定的搜尋列貼在頁首下方
    useEffect(() => {
        const header = document.querySelector('header')
        if (!header) return
        const measure = () => setHeaderHeight(header.getBoundingClientRect().height)
        measure()
        const ro = new ResizeObserver(measure)
        ro.observe(header)
        return () => ro.disconnect()
    }, [result])

    // 畫面更新（例如展開無人訂購區）後再捲動，並選取價格欄方便直接輸入
    useEffect(() => {
        if (!jumpTo) return
        const row = document.getElementById(`sku-row-${jumpTo.skuId}`)
        // 優先選取面板裡的價格欄（在畫面最上方，手機鍵盤彈出也看得到）；定版後面板沒有輸入框
        const input = document.getElementById('panel-price') as HTMLInputElement | null
        if (!row) return
        // 捲到固定搜尋列的正下方：捲動後搜尋列會貼在頁首下方，所以用「頁首高 + 搜尋列高」
        // （不能用搜尋列目前的位置：還沒捲動時它在原本的位置，比貼齊後低）
        // 搜尋列高度會因結果文字而變，跳轉當下實際量
        const header = document.querySelector('header')?.getBoundingClientRect().height ?? 0
        const bar = jumpBarRef.current?.offsetHeight ?? 0
        window.scrollTo({ top: window.scrollY + row.getBoundingClientRect().top - header - bar - 8, behavior: 'smooth' })
        input?.focus({ preventScroll: true })
        input?.select()
        const timer = setTimeout(() => setHighlight((h) => (h === jumpTo.skuId ? null : h)), 2000)
        return () => clearTimeout(timer)
    }, [jumpTo])

    const togglePlayer = async (userId: string) => {
        const next = !expanded[userId]
        setExpanded((prev) => ({ ...prev, [userId]: next }))
        if (next && !(userId in playerLines)) {
            const lines = await loadPlayerLines(code, userId)
            setPlayerLines((prev) => ({ ...prev, [userId]: lines }))
        }
    }

    useEffect(() => {
        let ignore = false
        loadSkus(code).then((r) => {
            if (!ignore) setResult(r)
        })
        return () => {
            ignore = true
        }
    }, [code])

    const switchTab = async (t: 'price' | 'player') => {
        setTab(t)
        if (t === 'player' && playerData === undefined) setPlayerData(await loadPlayers(code))
    }

    const toggleEmpty = async () => {
        const next = !showEmpty
        setShowEmpty(next)
        if (next && emptyRows === null) setEmptyRows(await loadEmptySkus(code))
    }

    const box = result?.box ?? null
    const demandRows = result?.rows ?? []
    const isPublished = !!box?.allocatedAt
    const isLocked = !!box?.pricesLockedAt
    const unpricedDemandRows = demandRows.filter((r) => r.price === null).length

    const inputValue = (r: SkuRow) => drafts[r.skuId] ?? (r.price === null ? '' : String(r.price))
    // 定版後：已有價格的品項要用「改價」（填原因、自動退款）；還沒定價的品項沒有人付過錢，可以直接定價
    const priceLocked = (r: SkuRow) => isLocked && r.price !== null
    const dirty = Object.keys(drafts).length > 0

    // 批量定價要套用的品項（「全部品項」時包含無人訂購的，需先載入）
    const batchTargets = [...demandRows, ...(batchAll ? (emptyRows ?? []) : [])].filter(
        (r) => batchRarities.includes(r.rarity) && (!batchOnlyUnpriced || inputValue(r) === '')
    )
    const batchPriceNum = Number(batchPrice)
    const batchPriceValid =
        batchPrice.trim() !== '' && Number.isInteger(batchPriceNum) && batchPriceNum >= 0 && batchPriceNum <= MAX_PRICE

    const toggleBatchRarity = (rarity: string) =>
        setBatchRarities((prev) => (prev.includes(rarity) ? prev.filter((r) => r !== rarity) : [...prev, rarity]))

    const setBatchScopeAll = async (all: boolean) => {
        setBatchAll(all)
        if (all && emptyRows === null) setEmptyRows(await loadEmptySkus(code))
    }

    // 只填進草稿，不直接儲存；套用到無人訂購的品項時展開該區，讓結果看得到
    const applyBatch = () => {
        if (!batchPriceValid || batchTargets.length === 0) return
        const value = String(batchPriceNum)
        setDrafts((prev) => ({ ...prev, ...Object.fromEntries(batchTargets.map((r) => [r.skuId, value])) }))
        if (batchTargets.some((r) => r.demand === 0)) setShowEmpty(true)
    }

    // 依符合程度排序：卡號完全相同 → 卡號結尾相同（例：015 → IMPH-JP015）→ 卡號包含 → 卡名包含
    const rankRows = (rows: SkuRow[], query: string) => {
        const kw = query.trim().toLowerCase()
        if (!kw) return []
        const num = (r: SkuRow) => r.cardNumber.toLowerCase()
        const tiers = [
            rows.filter((r) => num(r) === kw),
            rows.filter((r) => num(r).endsWith(kw)),
            rows.filter((r) => num(r).includes(kw)),
            rows.filter((r) => cardNameMatches(r, kw)),
        ]
        const seen = new Set<number>()
        return tiers.flat().filter((r) => !seen.has(r.skuId) && seen.add(r.skuId))
    }

    // 無人訂購的品項也要搜得到：還沒載入就先載入
    const ensureEmptyRows = async () => {
        if (emptyRows === null && box && box.emptyCount > 0) {
            const loaded = await loadEmptySkus(code)
            setEmptyRows(loaded)
            return loaded ?? []
        }
        return emptyRows ?? []
    }

    const jumpToRow = (target: SkuRow) => {
        setJumpMsg('')
        setPanelSku(target.skuId)
        // 收起建議清單、稀有度清單與批量定價，讓固定面板變矮，目標那一列才看得到
        setShowSuggest(false)
        setRarityPick(null)
        setShowBatch(false)
        if (target.demand === 0) setShowEmpty(true)
        setHighlight(target.skuId)
        jumpSeq.current += 1
        setJumpTo({ skuId: target.skuId, seq: jumpSeq.current })
    }

    // Enter / 前往：跳到最符合的品項
    const handleJump = async () => {
        if (!jumpQuery.trim() || !box) return
        const empty = await ensureEmptyRows()
        const target = rankRows([...demandRows, ...empty], jumpQuery)[0]
        if (!target) {
            setJumpMsg('找不到符合的卡號或卡名')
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

    // 重新載入品項（含已載入的無人訂購區），並清掉依玩家的快取
    const reloadPrices = async () => {
        const [r, empty] = await Promise.all([loadSkus(code), emptyRows !== null ? loadEmptySkus(code) : null])
        setResult(r)
        setEmptyRows(empty)
        setPlayerData(undefined)
        setExpanded({})
        setPlayerLines({})
    }

    // 呼叫後台 API；成功顯示訊息並重新載入
    const callApi = async (url: string, body: object, failLabel: string) => {
        setBusy(true)
        try {
            const res = await fetch(url, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(body),
            })
            const data = await res.json()
            if (!data.success) {
                alert(`${failLabel}: ${data.error}`)
                return false
            }
            if (data.message) alert(data.message)
            await reloadPrices()
            return true
        } catch (e) {
            console.error(e)
            alert(`${failLabel}，請確認網路狀態`)
            return false
        } finally {
            setBusy(false)
        }
    }

    const handleLock = async (lock: boolean) => {
        const msg = lock
            ? '確定定版價格？\n定版後玩家才能結帳，之後改價需要填原因，已結帳的玩家若多付會記一筆退款。'
            : '確定解除定版？\n解除後可以自由改價，但玩家在重新定版前都不能結帳。'
        if (!confirm(msg)) return
        await callApi(`/api/admin/boxes/${encodeURIComponent(code)}/price-lock`, { lock }, lock ? '定版失敗' : '解除定版失敗')
    }

    const handleReprice = async () => {
        if (!repricing) return
        const ok = await callApi(
            `/api/admin/boxes/${encodeURIComponent(code)}/reprice`,
            { skuId: repricing.skuId, price: Number(repricing.price), reason: repricing.reason, kind: repricing.kind },
            '改價失敗'
        )
        if (ok) setRepricing(null)
    }

    const handleSave = async () => {
        const items = Object.entries(drafts).map(([skuId, v]) => ({
            skuId: Number(skuId),
            price: v === '' ? null : Number(v),
        }))
        setSaving(true)
        try {
            const res = await fetch(`/api/admin/boxes/${encodeURIComponent(code)}/prices`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ items }),
            })
            const data = await res.json()
            if (!data.success) {
                alert('儲存失敗: ' + data.error)
                return
            }
            // 只重新載入目前已載入的部分；玩家費用下次切過去時重新載入
            const [r, empty] = await Promise.all([loadSkus(code), emptyRows !== null ? loadEmptySkus(code) : null])
            setResult(r)
            setEmptyRows(empty)
            setDrafts({})
            // 改價後玩家金額會變：清掉摘要與明細，下次切過去重新載入
            setPlayerData(undefined)
            setExpanded({})
            setPlayerLines({})
        } catch (e) {
            console.error(e)
            alert('儲存請求失敗，請確認網路狀態')
        } finally {
            setSaving(false)
        }
    }

    if (!result) return <div className="p-8 text-center text-gray-500">載入費用資料中...</div>

    if (result.error || !box) {
        return (
            <main className="min-h-screen bg-gray-100 text-gray-800">
                <AdminHeader title="💰 定價與費用" backHref={adminHome(code)} />
                <p className="p-8 text-center text-gray-500">{result.error || '找不到此卡盒'}</p>
            </main>
        )
    }

    // 搜尋建議（最多 5 筆）與品項少的稀有度快捷
    const RARE_LIMIT = 5
    const allRows = [...demandRows, ...(emptyRows ?? [])]
    const suggestions = rankRows(allRows, jumpQuery).slice(0, 5)
    const rareRarities = box.rarities.filter((r) => (box.rarityCounts[r] ?? 0) > 0 && box.rarityCounts[r] <= RARE_LIMIT)
    const panelRow = panelSku === null ? null : (allRows.find((r) => r.skuId === panelSku) ?? null)
    const pickRows = rarityPick
        ? allRows
              .filter((r) => r.rarity === rarityPick)
              .sort((a, b) => a.cardNumber.localeCompare(b.cardNumber) || a.skuId - b.skuId)
        : []

    const priceRow = (r: SkuRow) => (
        <div key={r.skuId} id={`sku-row-${r.skuId}`}>
        <div
            className={`flex items-center gap-2 py-2 transition-colors ${
                highlight === r.skuId ? 'bg-yellow-100 -mx-2 px-2 rounded-lg' : ''
            }`}
        >
            <div className="flex-1 min-w-0">
                {/* 卡號旁：到露天查價（新分頁）、複製卡號 */}
                <div className="flex items-center gap-1.5 text-[10px] text-gray-400">
                    <span className="truncate">{r.cardNumber}</span>
                    <RutenLookup cardNumber={r.cardNumber} />
                </div>
                <div className="text-sm font-bold truncate">
                    {r.name} <span className="text-xs font-normal bg-slate-100 px-1.5 rounded">{r.rarity}</span>
                </div>
                {r.demand > 0 && (
                    <div className="text-[10px] text-gray-500">
                        訂購 {r.demand} 張{isPublished && `・配到 ${r.allocated} 張`}
                    </div>
                )}
            </div>
            <span className="text-gray-400 text-sm">$</span>
            <input
                type="number"
                inputMode="numeric"
                min={0}
                max={MAX_PRICE}
                value={inputValue(r)}
                onChange={(e) => setDrafts((prev) => ({ ...prev, [r.skuId]: e.target.value }))}
                readOnly={priceLocked(r)}
                placeholder="未定價"
                id={`sku-price-${r.skuId}`}
                aria-label={`${r.cardNumber} ${r.name} ${r.rarity} 單價`}
                className={`w-24 text-right text-sm border rounded-lg px-2 py-1.5 ${
                    priceLocked(r)
                        ? 'bg-gray-100 text-gray-500'
                        : drafts[r.skuId] !== undefined
                          ? 'bg-amber-50 border-amber-300'
                          : 'bg-gray-50'
                }`}
            />
            {priceLocked(r) && (
                <button
                    onClick={() =>
                        setRepricing(
                            repricing?.skuId === r.skuId
                                ? null
                                : { skuId: r.skuId, price: r.price === null ? '' : String(r.price), reason: '', kind: '' }
                        )
                    }
                    disabled={busy}
                    className="shrink-0 text-xs underline text-slate-600"
                >
                    改價
                </button>
            )}
        </div>
        {repricing?.skuId === r.skuId && (
            <div className="bg-amber-50 border border-amber-200 rounded-lg p-2 mb-2 space-y-2 text-xs">
                <div className="flex items-center gap-2">
                    <span className="shrink-0 text-gray-600">新價格 $</span>
                    <input
                        type="number"
                        inputMode="numeric"
                        min={0}
                        max={MAX_PRICE}
                        value={repricing.price}
                        onChange={(e) => setRepricing({ ...repricing, price: e.target.value })}
                        aria-label="新價格"
                        className="w-24 text-right border rounded px-2 py-1 bg-white"
                    />
                    <input
                        value={repricing.reason}
                        onChange={(e) => setRepricing({ ...repricing, reason: e.target.value })}
                        placeholder="改價原因（會顯示給玩家）"
                        aria-label="改價原因"
                        className="flex-1 min-w-0 border rounded px-2 py-1 bg-white"
                    />
                </div>
                {/* 改價類型（必選）：決定已結帳的玩家要不要退款 */}
                <div className="space-y-1">
                    <label className="flex items-start gap-1.5">
                        <input
                            type="radio"
                            name={`reprice-kind-${r.skuId}`}
                            checked={repricing.kind === 'CORRECTION'}
                            onChange={() => setRepricing({ ...repricing, kind: 'CORRECTION' })}
                            className="mt-0.5"
                        />
                        <span>
                            <strong>修正價格</strong>（訂錯價）：已結帳的玩家降價時自動記一筆退款
                        </span>
                    </label>
                    <label className="flex items-start gap-1.5">
                        <input
                            type="radio"
                            name={`reprice-kind-${r.skuId}`}
                            checked={repricing.kind === 'MARKET'}
                            onChange={() => setRepricing({ ...repricing, kind: 'MARKET' })}
                            className="mt-0.5"
                        />
                        <span>
                            <strong>行情調整</strong>（折舊跌價、上調）：已結帳的不退款，還沒結帳的玩家會看到調整說明
                        </span>
                    </label>
                </div>
                <div className="flex items-center justify-between gap-2">
                    <span className="text-amber-800">不論哪一種，還沒結帳的玩家都用新價格；漲價不向已結帳的玩家補收。</span>
                    <span className="flex gap-2 shrink-0">
                        <button onClick={() => setRepricing(null)} disabled={busy} className="underline text-gray-500">
                            取消
                        </button>
                        <button
                            onClick={handleReprice}
                            disabled={busy || repricing.price.trim() === '' || !repricing.reason.trim() || !repricing.kind}
                            className="bg-amber-600 text-white px-3 py-1 rounded font-bold disabled:opacity-40"
                        >
                            確定改價
                        </button>
                    </span>
                </div>
            </div>
        )}
        </div>
    )

    const players = playerData?.players ?? []
    const grandTotal = players.reduce((sum, p) => sum + p.total, 0)
    const checkedOut = players.filter((p) => p.checkedOutAt)
    const notCheckedOut = players.filter((p) => !p.checkedOutAt)
    const checkedOutTotal = checkedOut.reduce((sum, p) => sum + p.total, 0)
    const grandUnpriced = players.reduce((sum, p) => sum + p.unpricedQty, 0)

    // 玩家一行摘要，點開才顯示（並載入）單卡明細
    const playerRow = (p: Player) => {
        const open = !!expanded[p.userId]
        const lines = playerLines[p.userId]
        return (
            <div key={p.userId}>
                <button
                    onClick={() => togglePlayer(p.userId)}
                    aria-expanded={open}
                    className="w-full flex items-center gap-2 px-4 py-3 text-left hover:bg-gray-50"
                >
                    <span className="text-gray-400 text-xs w-3">{open ? '▾' : '▸'}</span>
                    <span className="flex-1 min-w-0">
                        <span className="font-bold">{p.name}</span>
                        <span className="ml-2 text-xs text-gray-500">{p.totalQty} 張</span>
                        {p.checkedOutAt ? (
                            <span
                                className="ml-2 text-xs font-bold bg-emerald-100 text-emerald-800 px-1.5 py-0.5 rounded"
                                title={`結帳時間 ${new Date(p.checkedOutAt).toLocaleString()}`}
                            >
                                已結帳
                            </span>
                        ) : (
                            playerData?.published && (
                                <span className="ml-2 text-xs bg-gray-100 text-gray-500 px-1.5 py-0.5 rounded">未結帳</span>
                            )
                        )}
                        {p.supplementQty > 0 && (
                            <span className="ml-2 text-xs bg-amber-100 text-amber-800 px-1.5 py-0.5 rounded">
                                剩卡待補結帳 {p.supplementQty} 張
                            </span>
                        )}
                        {p.unpricedQty > 0 && (
                            <span className="ml-2 text-[10px] text-amber-700">{p.unpricedQty} 張未定價</span>
                        )}
                    </span>
                    <span className="text-base font-black text-emerald-700 shrink-0">{formatPrice(p.total)}</span>
                </button>
                {open && (
                    <div className="px-4 pb-3 pl-9 text-xs">
                        {lines === undefined ? (
                            <p className="text-gray-400 py-1">載入明細中...</p>
                        ) : lines === null ? (
                            <p className="text-red-500 py-1">明細載入失敗，請重新整理。</p>
                        ) : (
                            <div className="divide-y divide-gray-100 border-t border-gray-100">
                                {lines.map((l) => (
                                    <div key={`${l.skuId}:${l.unitPrice}`} className="flex items-center gap-2 py-1.5">
                                        <span className="flex-1 min-w-0 truncate">
                                            <span className="text-gray-400">{l.cardNumber}</span> {l.name}（{l.rarity}）
                                        </span>
                                        <span className="text-gray-500 shrink-0">
                                            {l.unitPrice === null ? '未定價' : formatPrice(l.unitPrice)} × {l.qty}
                                        </span>
                                        <span className="w-16 text-right font-bold shrink-0">
                                            {l.subtotal === null ? '—' : formatPrice(l.subtotal)}
                                        </span>
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>
                )}
            </div>
        )
    }

    return (
        <main className="min-h-screen bg-gray-100 pb-28 text-gray-800">
            <AdminHeader title="💰 定價與費用" subtitle={`${box.code} - ${box.name}`} backHref={adminHome(code)} />

            <div className="max-w-2xl mx-auto p-4 space-y-4">
                <div className="grid grid-cols-2 bg-white rounded-xl shadow-sm p-1 text-sm font-bold">
                    {(['price', 'player'] as const).map((t) => (
                        <button
                            key={t}
                            onClick={() => switchTab(t)}
                            className={`py-2 rounded-lg ${tab === t ? 'bg-slate-800 text-white' : 'text-gray-500'}`}
                        >
                            {t === 'price' ? '定價' : '依玩家'}
                        </button>
                    ))}
                </div>

                {tab === 'price' ? (
                    <>
                        {/* 價格定版 */}
                        {isLocked ? (
                            <div className="bg-emerald-50 border border-emerald-300 rounded-xl p-3 flex items-center justify-between gap-2 text-sm">
                                <span className="text-emerald-800">
                                    🔒 已於 {new Date(box.pricesLockedAt!).toLocaleString()} 定版
                                    <span className="block text-[11px] text-emerald-700">
                                        玩家可以結帳；要改價請按各品項的「改價」並填寫原因。還沒定價的品項（例如剩卡）可以直接填價格儲存。
                                    </span>
                                </span>
                                {box.checkedOutCount === 0 ? (
                                    <button
                                        onClick={() => handleLock(false)}
                                        disabled={busy}
                                        className="shrink-0 text-xs underline text-emerald-800"
                                    >
                                        解除定版
                                    </button>
                                ) : (
                                    <span className="shrink-0 text-[11px] text-gray-500">已有人結帳，不能解除</span>
                                )}
                            </div>
                        ) : (
                            <div className="bg-white border border-slate-200 rounded-xl p-3 space-y-2">
                                <div className="flex items-center justify-between gap-2">
                                    <span className="text-sm font-bold text-slate-700">🔓 價格尚未定版</span>
                                    <button
                                        onClick={() => handleLock(true)}
                                        disabled={busy || dirty || unpricedDemandRows > 0}
                                        className="shrink-0 bg-emerald-600 text-white px-4 py-1.5 rounded-lg font-bold text-sm disabled:opacity-40"
                                    >
                                        🔒 定版價格
                                    </button>
                                </div>
                                <p className="text-[11px] text-gray-500">
                                    {dirty
                                        ? '有修改還沒儲存，請先儲存價格再定版。'
                                        : unpricedDemandRows > 0
                                          ? `還有 ${unpricedDemandRows} 個有人訂購的品項沒有定價，全部定價後才能定版。`
                                          : '玩家目前看到的是預估價格；定版後玩家才能結帳。'}
                                </p>
                            </div>
                        )}

                        {/* 搜尋與批量定價：固定在頁首下方，捲到哪裡都能用 */}
                        <div
                            ref={jumpBarRef}
                            className="sticky z-[5] bg-gray-100 -mx-4 px-4 py-2 overflow-y-auto"
                            style={{ top: headerHeight, maxHeight: `calc(100vh - ${headerHeight}px - 24px)` }}
                        >
                            <div className="bg-white rounded-xl shadow-sm p-2 space-y-2">
                                <div className="flex items-center gap-2">
                                    <input
                                        value={jumpQuery}
                                        onChange={(e) => {
                                            setJumpQuery(e.target.value)
                                            setJumpMsg('')
                                            setPanelSku(null)
                                            setShowSuggest(true)
                                            setRarityPick(null)
                                        }}
                                        onFocus={() => {
                                            ensureEmptyRows()
                                            if (jumpQuery.trim()) setShowSuggest(true)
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
                                        disabled={!jumpQuery.trim()}
                                        className="shrink-0 bg-slate-800 text-white px-4 py-1.5 rounded-lg font-bold text-sm disabled:opacity-40"
                                    >
                                        前往
                                    </button>
                                </div>

                                {/* 輸入時的建議清單（最多 5 筆） */}
                                {showSuggest && jumpQuery.trim() && (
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
                                                    <span className="shrink-0 w-14 text-right text-gray-500">
                                                        {inputValue(r) === '' ? '未定價' : `$${inputValue(r)}`}
                                                    </span>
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
                                                    rarityPick === rarity
                                                        ? 'bg-indigo-600 text-white border-indigo-600'
                                                        : 'bg-white text-indigo-700 border-indigo-200'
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
                                            <p className="px-3 py-2 text-gray-400">載入中...</p>
                                        ) : (
                                            pickRows.map((r) => (
                                                <button
                                                    key={r.skuId}
                                                    onClick={() => jumpToRow(r)}
                                                    className="w-full flex items-center gap-2 px-3 py-2 text-left hover:bg-indigo-50"
                                                >
                                                    <span className="text-gray-400 w-24 shrink-0 truncate">{r.cardNumber}</span>
                                                    <span className="flex-1 min-w-0 truncate font-bold">{r.name}</span>
                                                    <span className="shrink-0 w-14 text-right text-gray-500">
                                                        {inputValue(r) === '' ? '未定價' : `$${inputValue(r)}`}
                                                    </span>
                                                </button>
                                            ))
                                        )}
                                    </div>
                                )}

                                {jumpMsg && <p className="text-[11px] text-red-600 px-1 truncate">{jumpMsg}</p>}

                                {/* 跳到的品項：直接在面板裡改價（和下方那一列是同一份草稿） */}
                                {panelRow && (
                                    <div className="flex items-center gap-2 bg-yellow-50 border border-yellow-300 rounded-lg px-2 py-1.5">
                                        <span className="flex-1 min-w-0 text-xs">
                                            <span className="text-gray-400 mr-1">{panelRow.cardNumber}</span>
                                            <span className="font-bold">{panelRow.name}</span>
                                            <span className="ml-1 bg-slate-100 px-1 rounded">{panelRow.rarity}</span>
                                        </span>
                                        {priceLocked(panelRow) ? (
                                            <span className="shrink-0 text-xs text-gray-500">
                                                ${inputValue(panelRow)}・已定版，請按該列「改價」
                                            </span>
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
                                                    onChange={(e) => setDrafts((prev) => ({ ...prev, [panelRow.skuId]: e.target.value }))}
                                                    onKeyDown={(e) => {
                                                        if (e.key === 'Enter') e.currentTarget.blur()
                                                    }}
                                                    placeholder="未定價"
                                                    aria-label={`${panelRow.cardNumber} ${panelRow.rarity} 單價`}
                                                    className={`w-24 text-right text-sm border rounded-lg px-2 py-1 ${
                                                        drafts[panelRow.skuId] !== undefined ? 'bg-amber-50 border-amber-300' : 'bg-white'
                                                    }`}
                                                />
                                            </>
                                        )}
                                        <button
                                            onClick={() => setPanelSku(null)}
                                            className="shrink-0 text-gray-400 px-1"
                                            aria-label="關閉"
                                        >
                                            ✕
                                        </button>
                                    </div>
                                )}

                                {/* 批量定價（定版後隱藏，可收合） */}
                                {!isLocked && (
                                    <div className="border-t pt-2 space-y-3">
                                        <button
                                            onClick={() => setShowBatch((v) => !v)}
                                            aria-expanded={showBatch}
                                            className="w-full flex justify-between text-sm font-bold text-slate-700 px-1"
                                        >
                                            <span>⚡ 批量定價</span>
                                            <span className="text-xs font-normal text-gray-400">{showBatch ? '收合 ▲' : '展開 ▼'}</span>
                                        </button>
                                        {showBatch && (
                                            <div className="space-y-3 px-1">
                                    <div className="flex flex-wrap gap-1.5">
                                        {box.rarities.map((rarity) => {
                                            const on = batchRarities.includes(rarity)
                                            return (
                                                <button
                                                    key={rarity}
                                                    onClick={() => toggleBatchRarity(rarity)}
                                                    aria-pressed={on}
                                                    className={`text-xs font-bold px-2.5 py-1 rounded-full border ${
                                                        on ? 'bg-slate-800 text-white border-slate-800' : 'bg-white text-slate-600 border-slate-300'
                                                    }`}
                                                >
                                                    {rarity}
                                                </button>
                                            )
                                        })}
                                    </div>
                                    <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-gray-600">
                                        <label className="flex items-center gap-1">
                                            <input type="radio" checked={batchOnlyUnpriced} onChange={() => setBatchOnlyUnpriced(true)} />
                                            只填未定價
                                        </label>
                                        <label className="flex items-center gap-1">
                                            <input type="radio" checked={!batchOnlyUnpriced} onChange={() => setBatchOnlyUnpriced(false)} />
                                            覆蓋已定價
                                        </label>
                                        <span className="text-gray-300">|</span>
                                        <label className="flex items-center gap-1">
                                            <input type="radio" checked={!batchAll} onChange={() => setBatchScopeAll(false)} />
                                            有人訂購的
                                        </label>
                                        <label className="flex items-center gap-1">
                                            <input type="radio" checked={batchAll} onChange={() => setBatchScopeAll(true)} />
                                            全部品項
                                        </label>
                                    </div>
                                    <div className="flex items-center gap-2">
                                        <span className="text-gray-400 text-sm">$</span>
                                        <input
                                            type="number"
                                            inputMode="numeric"
                                            min={0}
                                            max={MAX_PRICE}
                                            value={batchPrice}
                                            onChange={(e) => setBatchPrice(e.target.value)}
                                            placeholder="價格"
                                            aria-label="批量定價價格"
                                            className="w-28 text-right text-sm border rounded-lg px-2 py-1.5 bg-gray-50"
                                        />
                                        <button
                                            onClick={applyBatch}
                                            disabled={!batchPriceValid || batchTargets.length === 0 || (batchAll && emptyRows === null)}
                                            className="flex-1 bg-slate-800 text-white py-2 rounded-lg font-bold text-sm disabled:opacity-40"
                                        >
                                            {batchAll && emptyRows === null
                                                ? '載入品項中...'
                                                : batchRarities.length === 0
                                                  ? '請先選稀有度'
                                                  : `套用到 ${batchTargets.length} 個品項`}
                                        </button>
                                    </div>
                                    <p className="text-[10px] text-gray-400">
                                        套用後只是填進下方的輸入框（黃色），可再逐項調整，按「儲存價格」才會生效。
                                    </p>
                                            </div>
                                        )}
                                    </div>
                                )}
                            </div>
                        </div>

                        {!isLocked && box.checkedOutCount > 0 && (
                            <div className="bg-blue-50 border border-blue-200 text-blue-800 text-xs p-3 rounded-lg">
                                已有 {box.checkedOutCount} 位玩家結帳，他們的金額已鎖定；改價只會影響尚未結帳的玩家。
                            </div>
                        )}
                        <div className="bg-white p-4 rounded-xl shadow-sm">
                            <div className="flex items-center justify-between">
                                <h2 className="font-bold text-sm text-slate-700">有人訂購的品項（{demandRows.length}）</h2>
                                {unpricedDemandRows > 0 && (
                                    <span className="text-xs bg-amber-100 text-amber-800 px-2 py-0.5 rounded">{unpricedDemandRows} 個未定價</span>
                                )}
                            </div>
                            {demandRows.length === 0 ? (
                                <p className="text-xs text-gray-400 py-4 text-center">目前沒有人訂購。</p>
                            ) : (
                                <div className="divide-y divide-gray-100">{demandRows.map(priceRow)}</div>
                            )}
                        </div>
                        {box.emptyCount > 0 && (
                            <div className="bg-white p-4 rounded-xl shadow-sm">
                                <button onClick={toggleEmpty} className="text-sm font-bold text-slate-500 w-full text-left">
                                    {showEmpty ? '▾' : '▸'} 無人訂購的品項（{box.emptyCount}）
                                </button>
                                {showEmpty &&
                                    (emptyRows === null ? (
                                        <p className="text-xs text-gray-400 py-2">載入中...</p>
                                    ) : (
                                        <div className="divide-y divide-gray-100">{emptyRows.map(priceRow)}</div>
                                    ))}
                            </div>
                        )}
                    </>
                ) : playerData === undefined ? (
                    <p className="text-xs text-gray-400 text-center py-6">載入玩家費用中...</p>
                ) : playerData === null ? (
                    <p className="text-xs text-red-500 text-center py-6">玩家費用載入失敗，請重新整理。</p>
                ) : (
                    <>
                        <div className="bg-white p-4 rounded-xl shadow-sm space-y-1">
                            <div className="flex items-baseline justify-between">
                                <span className="text-sm text-gray-600">
                                    {players.length} 位玩家{playerData.published ? '（依配到的卡計算）' : '（配卡前預估）'}
                                </span>
                                <span className="text-xl font-black text-emerald-700">{formatPrice(grandTotal)}</span>
                            </div>
                            {playerData.published && (
                                <p className="text-xs text-gray-500">
                                    已結帳 {checkedOut.length} / {players.length} 位・{formatPrice(checkedOutTotal)}；未結帳{' '}
                                    {formatPrice(grandTotal - checkedOutTotal)}
                                </p>
                            )}
                            {grandUnpriced > 0 && (
                                <p className="text-xs text-amber-700">還有 {grandUnpriced} 張卡未定價，未計入金額。</p>
                            )}
                        </div>
                        {players.length === 0 ? (
                            <p className="text-xs text-gray-400 text-center py-6">
                                {playerData.published ? '沒有玩家配到卡。' : '目前沒有人訂購。'}
                            </p>
                        ) : (
                            <>
                                {notCheckedOut.length > 0 && (
                                    <div className="bg-white rounded-xl shadow-sm divide-y">
                                        {playerData.published && (
                                            <div className="px-4 py-2 text-xs font-bold text-slate-600">
                                                未結帳（{notCheckedOut.length} 位・{formatPrice(grandTotal - checkedOutTotal)}）
                                            </div>
                                        )}
                                        {notCheckedOut.map(playerRow)}
                                    </div>
                                )}
                                {checkedOut.length > 0 && (
                                    <div className="bg-white rounded-xl shadow-sm divide-y">
                                        <button
                                            onClick={() => setShowCheckedOut((v) => !v)}
                                            aria-expanded={showCheckedOut}
                                            className="w-full flex items-center justify-between px-4 py-3 text-sm font-bold text-emerald-800"
                                        >
                                            <span>
                                                {showCheckedOut ? '▾' : '▸'} ✅ 已結帳（{checkedOut.length} 位・{formatPrice(checkedOutTotal)}）
                                            </span>
                                            <span className="text-xs font-normal text-gray-400">金額已鎖定</span>
                                        </button>
                                        {showCheckedOut && checkedOut.map(playerRow)}
                                    </div>
                                )}
                            </>
                        )}
                    </>
                )}
            </div>

            {dirty && (
                <div className="fixed bottom-0 inset-x-0 bg-white border-t shadow-lg p-4">
                    <div className="max-w-2xl mx-auto flex items-center gap-3">
                        <span className="text-sm text-gray-600 flex-1">已修改 {Object.keys(drafts).length} 個品項</span>
                        <button onClick={() => setDrafts({})} disabled={saving} className="text-sm text-gray-500 underline">
                            放棄
                        </button>
                        <button
                            onClick={handleSave}
                            disabled={saving}
                            className="bg-slate-800 text-white px-6 py-2 rounded-lg font-bold text-sm disabled:opacity-50"
                        >
                            {saving ? '儲存中...' : '💾 儲存價格'}
                        </button>
                    </div>
                </div>
            )}
        </main>
    )
}
