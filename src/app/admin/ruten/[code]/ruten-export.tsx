'use client'

import { useEffect, useRef, useState } from 'react'
import { cardNameMatches } from '@/lib/display-name'
import Link from 'next/link'
import { useParams } from 'next/navigation'
import { formatPrice } from '@/lib/bill'
import {
    DEFAULT_RUTEN_SETTINGS,
    MAX_RUTEN_PRICE,
    ROUND_UNITS,
    RUTEN_CONDITIONS,
    RUTEN_LOCATIONS,
    RUTEN_STOCK_STATUS,
    TITLE_MAX,
    TITLE_VARS,
    buildTitle,
    formulaPrice,
    validateRutenSettings,
    type RutenItem,
    type RutenSettings,
} from '@/lib/ruten'
import AdminHeader, { adminHome } from '../../admin-header'
import RutenLookup from '../../ruten-lookup'
import LeftoverSaleToggle, { setLeftoverSale } from '../../leftover-sale-toggle'
import { sortRarities } from '@/lib/rarity'

// 導出露天批量上架：把剩卡匯出成 ruten_auction_new.csv
// - 開團後：公布配卡後還有剩的卡，數量 = 剩餘張數
// - 不開團、只上露天（卡盒維持準備中）：數量 = 開盒配卡頁填的開出張數；沒有群友價，露天價要個別指定或批次設定
// - 批次設定露天價：依稀有度一次填入露天價（只填進輸入框，按「儲存露天價」才生效）
// - 開出張數還有一鍵預填、沒確認的品項時提醒（張數可能比手上的卡多，上架後會超賣），導出前再確認一次
// - 開團的卡盒：上方有「群內剩卡加購」開關；群內加購還開著時按導出，先選「關閉群內加購再導出」或「兩邊都賣」
// - 露天價 = 個別指定的露天價（存在資料庫），否則用公式從群友價計算
// - 上架設定與公式記在這台裝置的瀏覽器，下次匯出不用重填
// - 匯出預覽上方有固定的搜尋列：輸入卡號後幾碼或卡名，跳到該卡並選取露天價欄
// - 手機輸入時：鍵盤打開期間隱藏底部的導出列；點價格欄後自動捲到不被搜尋列或鍵盤遮住的位置

const SETTINGS_KEY = 'ruten-export-settings'

// direct：不開團、只上露天（準備中的卡盒），數量 = 開出張數
type Preview = {
    box: { code: string; name: string; direct: boolean; leftoverClosedAt: string | null } | null
    items: RutenItem[]
    prefilledCount: number // 開出張數還是預填、沒確認的品項數
    error: string
}

async function loadPreview(code: string): Promise<Preview> {
    try {
        const res = await fetch(`/api/admin/boxes/${encodeURIComponent(code)}/ruten`)
        const data = await res.json()
        return data.success
            ? { box: data.box, items: data.items, prefilledCount: data.prefilledCount ?? 0, error: '' }
            : { box: null, items: [], prefilledCount: 0, error: data.error }
    } catch (e) {
        console.error(e)
        return { box: null, items: [], prefilledCount: 0, error: '載入失敗，請稍後再試' }
    }
}

function readSettings(): RutenSettings {
    try {
        const raw = localStorage.getItem(SETTINGS_KEY)
        return raw ? { ...DEFAULT_RUTEN_SETTINGS, ...JSON.parse(raw) } : DEFAULT_RUTEN_SETTINGS
    } catch {
        return DEFAULT_RUTEN_SETTINGS
    }
}

function saveSettings(s: RutenSettings) {
    try {
        localStorage.setItem(SETTINGS_KEY, JSON.stringify(s))
    } catch {
        // 無痕模式等無法儲存時，只是下次要重填
    }
}

export default function RutenExport() {
    const { code } = useParams<{ code: string }>()
    const [preview, setPreview] = useState<Preview | null>(null)
    const [settings, setSettings] = useState<RutenSettings>(DEFAULT_RUTEN_SETTINGS)
    // 個別露天價的草稿：'' = 清除（改回公式）
    const [drafts, setDrafts] = useState<Record<number, string>>({})
    const [busy, setBusy] = useState(false)
    // 匯出預覽的快速導航
    const [jumpQuery, setJumpQuery] = useState('')
    const [showSuggest, setShowSuggest] = useState(false)
    const [jumpTo, setJumpTo] = useState<{ skuId: number; seq: number } | null>(null)
    const [highlight, setHighlight] = useState<number | null>(null)
    const [headerHeight, setHeaderHeight] = useState(0)
    const jumpSeq = useRef(0)
    const jumpBarRef = useRef<HTMLDivElement>(null)
    // 手機（觸控）上正在輸入：隱藏底部導出列，避免和鍵盤一起蓋住輸入格
    const [typingOnTouch, setTypingOnTouch] = useState(false)
    // 批次設定露天價
    const [showBatch, setShowBatch] = useState(false)
    const [batchRarities, setBatchRarities] = useState<string[]>([])
    const [batchOnlyEmpty, setBatchOnlyEmpty] = useState(true)
    const [batchPrice, setBatchPrice] = useState('')
    // 群內剩卡加購還開著時，導出前的選擇視窗
    const [choiceOpen, setChoiceOpen] = useState(false)

    // 讓聚焦的輸入格出現在「固定搜尋列下方、鍵盤上方」：等鍵盤彈出、畫面縮小後再量
    const keepInputVisible = (el: HTMLElement) => {
        setTimeout(() => {
            const rect = el.getBoundingClientRect()
            const header = document.querySelector('header')?.getBoundingClientRect().height ?? 0
            const bar = jumpBarRef.current?.offsetHeight ?? 0
            const minTop = header + bar + 8
            const maxBottom = (window.visualViewport?.height ?? window.innerHeight) - 8
            if (rect.top < minTop) window.scrollBy({ top: rect.top - minTop, behavior: 'smooth' })
            else if (rect.bottom > maxBottom) window.scrollBy({ top: rect.bottom - maxBottom, behavior: 'smooth' })
        }, 300)
    }

    // 量頁首高度，讓搜尋列貼在頁首下方
    useEffect(() => {
        const header = document.querySelector('header')
        if (!header) return
        const measure = () => setHeaderHeight(header.getBoundingClientRect().height)
        measure()
        const ro = new ResizeObserver(measure)
        ro.observe(header)
        return () => ro.disconnect()
    }, [preview])

    // 跳到該卡：捲到搜尋列正下方，選取露天價欄
    useEffect(() => {
        if (!jumpTo) return
        const row = document.getElementById(`ruten-row-${jumpTo.skuId}`)
        const input = document.getElementById(`ruten-price-${jumpTo.skuId}`) as HTMLInputElement | null
        if (!row) return
        const header = document.querySelector('header')?.getBoundingClientRect().height ?? 0
        const bar = jumpBarRef.current?.offsetHeight ?? 0
        window.scrollTo({ top: window.scrollY + row.getBoundingClientRect().top - header - bar - 8, behavior: 'smooth' })
        input?.focus({ preventScroll: true })
        input?.select()
        const timer = setTimeout(() => setHighlight((h) => (h === jumpTo.skuId ? null : h)), 2000)
        return () => clearTimeout(timer)
    }, [jumpTo])

    useEffect(() => {
        let ignore = false
        const saved = readSettings()
        loadPreview(code).then((p) => {
            if (ignore) return
            setSettings(saved)
            setPreview(p)
        })
        return () => {
            ignore = true
        }
    }, [code])

    const update = (patch: Partial<RutenSettings>) => setSettings((prev) => ({ ...prev, ...patch }))

    const items = preview?.items ?? []
    const invalid = validateRutenSettings(settings)
    // 公式設定有誤時先不算公式價，避免顯示錯誤的數字
    const formulaOf = (i: RutenItem) => (invalid ? null : formulaPrice(i.groupPrice, settings))
    const overrideValue = (i: RutenItem) => drafts[i.skuId] ?? (i.rutenPrice === null ? '' : String(i.rutenPrice))
    const draftError = Object.values(drafts).some((v) => {
        if (v === '') return false
        const n = Number(v)
        return !Number.isInteger(n) || n < 0 || n > MAX_RUTEN_PRICE
    })
    const finalOf = (i: RutenItem) => {
        const v = overrideValue(i)
        return v !== '' ? Number(v) : formulaOf(i)
    }
    const exportable = items.filter((i) => finalOf(i) !== null)
    const totalQty = exportable.reduce((sum, i) => sum + i.qty, 0)
    const dirty = Object.keys(drafts).length > 0

    // 批次設定露天價：選稀有度 → 只填還沒個別指定的（或覆蓋）→ 填進輸入框，按「儲存露天價」才生效
    const rarities = sortRarities([...new Set(items.map((i) => i.rarity))], (r) => r)
    const batchTargets = items.filter((i) => batchRarities.includes(i.rarity) && (!batchOnlyEmpty || overrideValue(i) === ''))
    const batchPriceNum = Number(batchPrice)
    const batchPriceValid =
        batchPrice.trim() !== '' && Number.isInteger(batchPriceNum) && batchPriceNum >= 0 && batchPriceNum <= MAX_RUTEN_PRICE
    const toggleBatchRarity = (rarity: string) =>
        setBatchRarities((prev) => (prev.includes(rarity) ? prev.filter((r) => r !== rarity) : [...prev, rarity]))
    const applyBatch = () => {
        if (!batchPriceValid || batchTargets.length === 0) return
        const value = String(batchPriceNum)
        setDrafts((prev) => ({ ...prev, ...Object.fromEntries(batchTargets.map((i) => [i.skuId, value])) }))
    }

    // 儲存個別露天價；成功回傳 true
    const saveOverrides = async () => {
        const changed = Object.entries(drafts).map(([skuId, v]) => ({
            skuId: Number(skuId),
            rutenPrice: v === '' ? null : Number(v),
        }))
        if (changed.length === 0) return true
        const res = await fetch(`/api/admin/boxes/${encodeURIComponent(code)}/ruten`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ items: changed }),
        })
        const data = await res.json()
        if (!data.success) {
            alert('露天價儲存失敗: ' + data.error)
            return false
        }
        setDrafts({})
        setPreview(await loadPreview(code))
        return true
    }

    const handleSaveOverrides = async () => {
        setBusy(true)
        try {
            await saveOverrides()
        } catch (e) {
            console.error(e)
            alert('儲存請求失敗，請確認網路狀態')
        } finally {
            setBusy(false)
        }
    }

    // 按「導出」：檢查 → 預填提醒 → 開團且群內加購還開著時先選擇 → 導出
    const handleExportClick = () => {
        if (invalid) {
            alert(invalid)
            return
        }
        if (draftError) {
            alert('有露天價格式錯誤，請修正後再匯出')
            return
        }
        if (
            preview &&
            preview.prefilledCount > 0 &&
            !confirm(
                `⚠️ 還有 ${preview.prefilledCount} 項的開出張數是預填的、沒有確認過，上架張數可能比手上的卡多（買家下單後會沒貨）。\n\n確定照目前的張數導出？`
            )
        ) {
            return
        }
        if (preview?.box && !preview.box.direct && !preview.box.leftoverClosedAt) {
            setChoiceOpen(true)
            return
        }
        handleExport()
    }

    // 選擇視窗：關閉群內加購再導出（剩卡只在露天賣）
    const closeAndExport = async () => {
        setChoiceOpen(false)
        setBusy(true)
        const ok = await setLeftoverSale(code, false)
        if (ok) setPreview(await loadPreview(code))
        setBusy(false)
        if (ok) await handleExport()
    }

    const handleExport = async () => {
        saveSettings(settings)
        setBusy(true)
        try {
            // 有改過但還沒存的露天價先存，匯出才會用到
            if (!(await saveOverrides())) return
            const res = await fetch(`/api/admin/boxes/${encodeURIComponent(code)}/ruten`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(settings),
            })
            if (!res.ok) {
                const data = await res.json().catch(() => ({ error: '匯出失敗' }))
                alert('匯出失敗: ' + data.error)
                return
            }
            const blob = await res.blob()
            const url = URL.createObjectURL(blob)
            const a = document.createElement('a')
            a.href = url
            a.download = 'ruten_auction_new.csv' // 露天規定的檔名
            document.body.appendChild(a)
            a.click()
            a.remove()
            URL.revokeObjectURL(url)

            const replaced = Number(res.headers.get('X-Ruten-Replaced') ?? 0)
            if (replaced > 0) {
                alert(
                    `已下載，但有 ${replaced} 列含有 Big5 無法表示的字（例如表情符號、部分日文），已變成「?」。\n` +
                        '可以改用 UTF-8 編碼再匯出一次，或調整物品名稱範本。'
                )
            }
        } catch (e) {
            console.error(e)
            alert('匯出請求失敗，請確認網路狀態')
        } finally {
            setBusy(false)
        }
    }

    if (!preview) return <div className="p-8 text-center text-gray-500">載入剩卡中...</div>

    if (preview.error || !preview.box) {
        return (
            <main className="min-h-screen bg-gray-100 text-gray-800">
                <AdminHeader title="🛒 導出露天批量上架工具" backHref={adminHome(code)} />
                <p className="p-8 text-center text-gray-500">{preview.error || '找不到此卡盒'}</p>
            </main>
        )
    }

    // 依符合程度排序：卡號完全相同 → 卡號結尾相同（例：015）→ 卡號包含 → 卡名包含
    const rankItems = (query: string) => {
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
    const suggestions = rankItems(jumpQuery).slice(0, 5)
    const jumpToItem = (i: RutenItem) => {
        setShowSuggest(false)
        setHighlight(i.skuId)
        jumpSeq.current += 1
        setJumpTo({ skuId: i.skuId, seq: jumpSeq.current })
    }

    const field = 'w-full text-sm border rounded-lg px-2 py-1.5 bg-gray-50'
    const footerMessage = invalid
        ? invalid
        : draftError
          ? '有露天價格式錯誤'
          : `${exportable.length} 項・${totalQty} 張${dirty ? `・${Object.keys(drafts).length} 項露天價未儲存` : ''}`

    return (
        <main className="min-h-screen bg-gray-100 pb-28 text-gray-800">
            <AdminHeader
                title="🛒 導出露天批量上架工具"
                subtitle={`${preview.box.code}・${preview.box.direct ? '不開團' : '剩卡'} ${items.length} 項`}
                backHref={adminHome(code)}
            />

            <div className="max-w-2xl mx-auto p-4 space-y-4">
                {preview.box.direct ? (
                    <div className="bg-sky-50 border border-sky-200 text-sky-900 text-xs p-3 rounded-lg space-y-1">
                        <p>
                            這盒<strong>沒有開團</strong>（準備中，群友看不到），數量 = 開盒配卡頁填的開出張數。
                            {items.length === 0 && ' 目前還沒有填開出張數的品項。'}
                        </p>
                        <p>沒有群友價，露天價請在下方逐張填寫，或用「批次設定露天價」依稀有度一次填入。</p>
                        <Link href={`/admin/opening/${encodeURIComponent(preview.box.code)}`} className="inline-block underline font-bold">
                            🎴 到開盒配卡填開出張數 →
                        </Link>
                    </div>
                ) : (
                    <p className="text-xs text-gray-500">
                        匯出公布配卡後還有剩的卡，數量為剩餘張數。露天價和群友價分開：可在下方個別指定，沒指定的依「露天價公式」從群友價計算。
                    </p>
                )}
                {/* 開團的卡盒：群內剩卡加購開關（剩卡轉露天時關閉，避免兩邊重複賣出） */}
                {!preview.box.direct && (
                    <LeftoverSaleToggle
                        code={preview.box.code}
                        closedAt={preview.box.leftoverClosedAt}
                        onChange={async () => setPreview(await loadPreview(code))}
                    />
                )}
                {preview.prefilledCount > 0 && (
                    <div className="bg-amber-50 border border-amber-300 text-amber-900 text-xs p-3 rounded-lg space-y-1">
                        <p>
                            ⚠️ 還有 <strong>{preview.prefilledCount}</strong> 項的開出張數是<strong>預填的、沒有確認過</strong>，
                            張數可能比手上的卡多，上架後買家下單會沒貨。
                        </p>
                        <Link href={`/admin/opening/${encodeURIComponent(preview.box.code)}`} className="inline-block underline font-bold">
                            🎴 到開盒配卡核對（黃色的列）→
                        </Link>
                    </div>
                )}
                <p className="text-xs text-gray-500">
                    下載的 <code>ruten_auction_new.csv</code> 可直接在露天「Excel 大量上架」上傳。
                </p>


                {/* 露天價公式 */}
                <section className="bg-white p-4 rounded-xl shadow-sm border border-slate-200 space-y-3">
                    <h2 className="font-bold text-sm text-slate-700">💲 露天價公式</h2>
                    <p className="text-[11px] text-gray-500">
                        露天價 = 群友價 × 倍率 + 加價，再無條件進位到取整單位，且不低於最低價。可把露天手續費、包材與運費成本算進來。
                    </p>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs text-gray-600">
                        <label className="space-y-1">
                            <span>倍率</span>
                            <input
                                value={settings.priceRate}
                                onChange={(e) => update({ priceRate: e.target.value })}
                                inputMode="decimal"
                                className={field}
                            />
                        </label>
                        <label className="space-y-1">
                            <span>加價（元）</span>
                            <input
                                value={settings.priceAdd}
                                onChange={(e) => update({ priceAdd: e.target.value })}
                                inputMode="numeric"
                                className={field}
                            />
                        </label>
                        <label className="space-y-1">
                            <span>取整單位</span>
                            <select value={settings.roundTo} onChange={(e) => update({ roundTo: e.target.value })} className={field}>
                                {ROUND_UNITS.map((u) => (
                                    <option key={u} value={u}>
                                        {u === '1' ? '個位（不取整）' : `${u} 元`}
                                    </option>
                                ))}
                            </select>
                        </label>
                        <label className="space-y-1">
                            <span>最低價（元）</span>
                            <input
                                value={settings.minPrice}
                                onChange={(e) => update({ minPrice: e.target.value })}
                                inputMode="numeric"
                                className={field}
                            />
                        </label>
                    </div>
                </section>

                {/* 上架設定 */}
                <section className="bg-white p-4 rounded-xl shadow-sm border border-slate-200 space-y-3">
                    <h2 className="font-bold text-sm text-slate-700">⚙️ 上架設定</h2>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs text-gray-600">
                        <label className="space-y-1">
                            <span>
                                露天類別編號 <span className="text-red-600">*</span>
                            </span>
                            <input
                                value={settings.category}
                                onChange={(e) => update({ category: e.target.value })}
                                inputMode="numeric"
                                placeholder="例：00220002000400040003"
                                className={field}
                            />
                        </label>
                        <label className="space-y-1">
                            <span>自訂賣場分類編號</span>
                            <input
                                value={settings.storeCategory}
                                onChange={(e) => update({ storeCategory: e.target.value })}
                                inputMode="numeric"
                                placeholder="選填"
                                className={field}
                            />
                        </label>
                        <label className="space-y-1">
                            <span>物品所在地</span>
                            <select value={settings.location} onChange={(e) => update({ location: e.target.value })} className={field}>
                                <option value="">（不填）</option>
                                {RUTEN_LOCATIONS.map((l) => (
                                    <option key={l} value={l}>
                                        {l}
                                    </option>
                                ))}
                            </select>
                        </label>
                        <label className="space-y-1">
                            <span>物品新舊</span>
                            <select value={settings.condition} onChange={(e) => update({ condition: e.target.value })} className={field}>
                                {RUTEN_CONDITIONS.map((c) => (
                                    <option key={c} value={c}>
                                        {c}
                                    </option>
                                ))}
                            </select>
                        </label>
                        <label className="space-y-1">
                            <span>備貨狀態</span>
                            <select value={settings.stockStatus} onChange={(e) => update({ stockStatus: e.target.value })} className={field}>
                                {Object.entries(RUTEN_STOCK_STATUS).map(([v, label]) => (
                                    <option key={v} value={v}>
                                        {label}
                                    </option>
                                ))}
                            </select>
                        </label>
                        <label className="space-y-1">
                            <span>檔案編碼</span>
                            <select
                                value={settings.encoding}
                                onChange={(e) => update({ encoding: e.target.value as RutenSettings['encoding'] })}
                                className={field}
                            >
                                <option value="big5">Big5（同 Excel 另存 CSV，建議）</option>
                                <option value="utf8">UTF-8</option>
                            </select>
                        </label>
                    </div>
                    <label className="block space-y-1 text-xs text-gray-600">
                        <span>
                            物品名稱範本（限 {TITLE_MAX} 字，超過會截斷）・可用 {TITLE_VARS.join(' ')}
                        </span>
                        <input value={settings.titleTemplate} onChange={(e) => update({ titleTemplate: e.target.value })} className={field} />
                    </label>
                    <label className="block space-y-1 text-xs text-gray-600">
                        <span>物品說明（選填，可用 HTML，每項都相同）</span>
                        <textarea
                            rows={3}
                            value={settings.description}
                            onChange={(e) => update({ description: e.target.value })}
                            className={field}
                        />
                    </label>
                </section>

                {/* 預覽與個別露天價 */}
                <section
                    className="bg-white rounded-xl shadow-sm border border-slate-200"
                    onFocus={(e) => {
                        if (e.target instanceof HTMLInputElement && window.matchMedia('(pointer: coarse)').matches) {
                            setTypingOnTouch(true)
                        }
                    }}
                    onBlur={() => setTypingOnTouch(false)}
                >
                    <div className="flex items-center justify-between px-4 pt-4 pb-2">
                        <h2 className="font-bold text-sm text-slate-700">👀 匯出預覽（{exportable.length} 項）</h2>
                        {dirty && (
                            <button
                                onClick={handleSaveOverrides}
                                disabled={busy || draftError}
                                className="text-xs bg-slate-800 text-white px-3 py-1 rounded font-bold disabled:opacity-40"
                            >
                                💾 儲存露天價
                            </button>
                        )}
                    </div>
                    <p className="px-4 pb-2 text-[10px] text-gray-400">
                        露天價欄位留空 = 依公式計算（灰字為公式價）；填入數字 = 個別指定，會存起來下次沿用。沒有價格的剩卡會變淡、不會匯出。
                    </p>

                    {/* 批次設定露天價（可收合） */}
                    {items.length > 0 && (
                        <div className="mx-4 mb-3 border rounded-lg">
                            <button
                                onClick={() => setShowBatch((v) => !v)}
                                aria-expanded={showBatch}
                                className="w-full flex justify-between px-3 py-2 text-xs font-bold text-slate-700"
                            >
                                <span>⚡ 批次設定露天價</span>
                                <span className="font-normal text-gray-400">{showBatch ? '收合 ▲' : '展開 ▼'}</span>
                            </button>
                            {showBatch && (
                                <div className="space-y-2 px-3 pb-3">
                                    <div className="flex flex-wrap gap-1.5">
                                        {rarities.map((rarity) => {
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
                                            <input type="radio" checked={batchOnlyEmpty} onChange={() => setBatchOnlyEmpty(true)} />
                                            只填還沒指定的
                                        </label>
                                        <label className="flex items-center gap-1">
                                            <input type="radio" checked={!batchOnlyEmpty} onChange={() => setBatchOnlyEmpty(false)} />
                                            覆蓋已指定的
                                        </label>
                                    </div>
                                    <div className="flex items-center gap-2">
                                        <span className="text-gray-400 text-sm">$</span>
                                        <input
                                            type="number"
                                            inputMode="numeric"
                                            min={0}
                                            max={MAX_RUTEN_PRICE}
                                            value={batchPrice}
                                            onChange={(e) => setBatchPrice(e.target.value)}
                                            placeholder="露天價"
                                            aria-label="批次設定的露天價"
                                            className="w-28 text-right text-sm border rounded-lg px-2 py-1.5 bg-gray-50"
                                        />
                                        <button
                                            onClick={applyBatch}
                                            disabled={!batchPriceValid || batchTargets.length === 0}
                                            className="flex-1 bg-slate-800 text-white py-2 rounded-lg font-bold text-xs disabled:opacity-40"
                                        >
                                            {batchRarities.length === 0 ? '請先選稀有度' : `套用到 ${batchTargets.length} 個品項`}
                                        </button>
                                    </div>
                                    <p className="text-[10px] text-gray-400">
                                        套用後只是填進下方的露天價欄（黃色），可再逐項調整，按「💾 儲存露天價」或導出時才會存起來。
                                    </p>
                                </div>
                            )}
                        </div>
                    )}
                    {items.length > 0 && (
                        <div ref={jumpBarRef} className="sticky z-[5] bg-white border-y px-4 py-2 space-y-2" style={{ top: headerHeight }}>
                            <input
                                value={jumpQuery}
                                onChange={(e) => {
                                    setJumpQuery(e.target.value)
                                    setShowSuggest(true)
                                }}
                                onFocus={() => jumpQuery.trim() && setShowSuggest(true)}
                                onKeyDown={(e) => {
                                    if (e.key === 'Enter' && suggestions[0]) jumpToItem(suggestions[0])
                                    if (e.key === 'Escape') setShowSuggest(false)
                                }}
                                placeholder="跳到卡號（例：015）或卡名"
                                aria-label="輸入卡號或卡名跳到該卡"
                                enterKeyHint="go"
                                className="w-full text-sm border rounded-lg px-3 py-1.5 bg-gray-50"
                            />
                            {showSuggest && jumpQuery.trim() && (
                                <div className="border rounded-lg divide-y text-xs">
                                    {suggestions.length === 0 ? (
                                        <p className="px-3 py-2 text-gray-400">找不到符合的剩卡</p>
                                    ) : (
                                        suggestions.map((i) => (
                                            <button
                                                key={i.skuId}
                                                onClick={() => jumpToItem(i)}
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
                    )}
                    {items.length === 0 ? (
                        <p className="text-xs text-gray-400 text-center py-6">
                            {preview.box.direct ? '還沒有填開出張數的品項，請先到開盒配卡填寫。' : '目前沒有剩卡。'}
                        </p>
                    ) : (
                        <div className="divide-y divide-gray-100 text-xs">
                            {items.map((i) => {
                                const title = buildTitle(settings.titleTemplate, i)
                                const formula = formulaOf(i)
                                const value = overrideValue(i)
                                const changed = drafts[i.skuId] !== undefined
                                const final = finalOf(i)
                                return (
                                    <div
                                        key={i.skuId}
                                        id={`ruten-row-${i.skuId}`}
                                        className={`flex items-center gap-2 px-4 py-2 transition-colors ${final === null ? 'opacity-50' : ''} ${
                                            highlight === i.skuId ? 'bg-yellow-100' : ''
                                        }`}
                                    >
                                        <span className="flex-1 min-w-0">
                                            {/* 標題完整顯示：單行、太長時左右滑動（不截成 ...） */}
                                            <span className="block scroll-line font-bold">{title || '（名稱為空）'}</span>
                                            <span className="flex items-center gap-1.5 text-[10px] text-gray-400">
                                                <span className="flex-1 min-w-0 scroll-line">
                                                    群友價 {i.groupPrice === null ? '未定價' : formatPrice(i.groupPrice)}・料號 {i.cardNumber}-{i.rarity}
                                                    {!i.imageUrl && '・無圖片'}
                                                </span>
                                                {/* 到露天查價（新分頁）、複製卡號 */}
                                                <RutenLookup cardNumber={i.cardNumber} />
                                            </span>
                                        </span>
                                        <span className="shrink-0 text-gray-400">$</span>
                                        <input
                                            type="number"
                                            inputMode="numeric"
                                            min={0}
                                            max={MAX_RUTEN_PRICE}
                                            value={value}
                                            onChange={(e) => setDrafts((prev) => ({ ...prev, [i.skuId]: e.target.value }))}
                                            placeholder={formula === null ? '無價格' : String(formula)}
                                            id={`ruten-price-${i.skuId}`}
                                            onFocus={(e) => keepInputVisible(e.currentTarget)}
                                            aria-label={`${i.cardNumber} ${i.rarity} 露天價`}
                                            className={`w-24 shrink-0 text-right border rounded-lg px-2 py-1 ${
                                                changed ? 'bg-amber-50 border-amber-300' : value !== '' ? 'bg-orange-50 border-orange-200' : 'bg-gray-50'
                                            }`}
                                        />
                                        <span className="shrink-0 w-12 text-right font-bold">× {i.qty}</span>
                                    </div>
                                )
                            })}
                        </div>
                    )}
                </section>
            </div>

            {/* 底部：導出按鈕（手機輸入時先隱藏，收起鍵盤後出現） */}
            <div className={`fixed bottom-0 inset-x-0 bg-white border-t shadow-lg p-3 ${typingOnTouch ? 'hidden' : ''}`}>
                <div className="max-w-2xl mx-auto flex items-center gap-3">
                    <span className={`flex-1 text-xs ${invalid || draftError ? 'text-amber-700' : 'text-gray-500'}`}>{footerMessage}</span>
                    <button
                        onClick={handleExportClick}
                        disabled={busy || exportable.length === 0 || !!invalid || draftError}
                        className="bg-orange-600 text-white px-5 py-2.5 rounded-lg font-bold text-sm hover:bg-orange-700 disabled:opacity-40"
                    >
                        {busy ? '處理中...' : '⬇️ 導出露天批量上架'}
                    </button>
                </div>
            </div>

            {/* 群內剩卡加購還開著時，導出前先選擇 */}
            {choiceOpen && (
                <div className="fixed inset-0 z-30 bg-black/40 flex items-end sm:items-center justify-center p-4" role="dialog" aria-modal="true">
                    <div className="bg-white rounded-2xl shadow-xl w-full max-w-sm p-5 space-y-3">
                        <h2 className="font-bold text-slate-800">群內剩卡加購還開著</h2>
                        <p className="text-xs text-gray-600">
                            剩卡上露天後，群友也還能在群內買同一批剩卡，兩邊可能重複賣出同一張卡。要怎麼處理？
                        </p>
                        <button onClick={closeAndExport} className="w-full bg-orange-600 text-white py-2.5 rounded-lg font-bold text-sm">
                            關閉群內加購，再導出（建議）
                        </button>
                        <button
                            onClick={() => {
                                setChoiceOpen(false)
                                handleExport()
                            }}
                            className="w-full border border-slate-300 text-slate-700 py-2.5 rounded-lg font-bold text-sm"
                        >
                            兩邊都賣，直接導出
                        </button>
                        <p className="text-[11px] text-amber-800 bg-amber-50 rounded px-2 py-1.5">
                            選「兩邊都賣」：群友在群內買走後，露天的數量不會自動減少，要到露天手動調整；露天賣出後，請到開盒配卡調低開出張數（原因填「已在露天售出」）。
                        </p>
                        <button onClick={() => setChoiceOpen(false)} className="w-full text-xs text-gray-500 underline">
                            取消
                        </button>
                    </div>
                </div>
            )}
        </main>
    )
}
