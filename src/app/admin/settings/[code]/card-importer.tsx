'use client'

import { useState } from 'react'
import type { PreviewRow } from '@/lib/box/card-import'

// 卡盒設定頁的「匯入卡表」
// 1. 貼上遊戯王カードWiki 的卡盒網址按「讀取」，或貼上卡表文字 / JSON 按「解析」
// 2. 伺服器解析卡號、日文卡名、稀有度，並向百鴿查中文卡名（轉繁體）
// 3. 預覽：可修改中文名；不認得的稀有度以黃色提醒、沒有中文名以灰字提醒
//    卡盒裡已有中文名的卡，預設保留原本的中文名（讀取前可勾選「改用這次讀到的」）；
//    和這次讀到的不同時列出來，可以全部或逐張切換
// 4. 確認後按「匯入」：確認視窗列出會被覆蓋 / 清除的中文名；同卡號會更新卡名、補上新的稀有度，不會刪除既有的卡或稀有度
//    預覽裡的中文名就是匯入後的值（清空 = 清除中文名）

const WIKI_EXAMPLE = 'https://yugioh-wiki.net/?IMMORTAL%20PHOENIX'
const CHANGE_LIST_MAX = 8

// 卡盒裡已有中文名、且和這次讀到的不同
const isZhConflict = (r: PreviewRow) => !!r.existing?.zh && !!r.incomingZh && r.existing.zh !== r.incomingZh
// 匯入後中文名會變動（覆蓋或清除）的已有卡
const isZhChanged = (r: PreviewRow) => !!r.existing?.zh && r.existing.zh !== r.nameZh

export default function CardImporter({ code, onImported }: { code: string; onImported: () => void }) {
    const [mode, setMode] = useState<'url' | 'text'>('url')
    const [url, setUrl] = useState('')
    const [text, setText] = useState('')
    const [rows, setRows] = useState<PreviewRow[] | null>(null)
    // 讀取前的選擇：已有中文名的卡要不要直接改用這次讀到的（預設保留原本的）
    const [overwriteZh, setOverwriteZh] = useState(false)
    const [zhFailed, setZhFailed] = useState(false)
    const [busy, setBusy] = useState(false)

    const preview = async () => {
        setBusy(true)
        try {
            const res = await fetch('/api/admin/import/preview', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(mode === 'url' ? { boxCode: code, url } : { boxCode: code, text }),
            })
            const data = await res.json()
            if (!data.success) {
                alert('讀取失敗: ' + data.error)
                return
            }
            const previewRows: PreviewRow[] = data.rows
            setRows(overwriteZh ? previewRows.map((r) => (isZhConflict(r) ? { ...r, nameZh: r.incomingZh } : r)) : previewRows)
            setZhFailed(!!data.zhLookupFailed)
        } catch (e) {
            console.error(e)
            alert('讀取請求失敗，請確認網路狀態')
        } finally {
            setBusy(false)
        }
    }

    const handleImport = async () => {
        if (!rows) return
        const unknown = [...new Set(rows.flatMap((r) => r.unknownRarities))]
        const changed = rows.filter(isZhChanged)
        const overwritten = changed.filter((r) => r.nameZh)
        const cleared = changed.filter((r) => !r.nameZh)
        const list = (items: string[]) => items.slice(0, CHANGE_LIST_MAX).join('\n') + (items.length > CHANGE_LIST_MAX ? '\n…' : '')
        const msg =
            `確定匯入 ${rows.length} 張卡？` +
            (overwritten.length > 0
                ? `\n\n⚠️ 會覆蓋 ${overwritten.length} 張卡原本的中文名：\n` +
                  list(overwritten.map((r) => `${r.cardNumber} ${r.existing!.zh} → ${r.nameZh}`))
                : '') +
            (cleared.length > 0
                ? `\n\n⚠️ 會清除 ${cleared.length} 張卡的中文名（改顯示日文名）：\n` +
                  list(cleared.map((r) => `${r.cardNumber} ${r.existing!.zh}`))
                : '') +
            (unknown.length > 0 ? `\n\n⚠️ 有不認得的稀有度會照原文建立：${unknown.join('、')}` : '')
        if (!confirm(msg)) return
        setBusy(true)
        try {
            const res = await fetch('/api/admin/import', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    boxCode: code,
                    // 預覽裡的中文名就是最後要的值（已帶出原本的中文名），空白 = 清除
                    zhMode: 'exact',
                    cardsData: rows.map((r) => ({
                        cardNumber: r.cardNumber,
                        name: r.name,
                        nameZh: r.nameZh ?? '',
                        imageUrl: r.imageUrl ?? '',
                        rarities: r.rarities,
                    })),
                }),
            })
            const data = await res.json()
            alert(data.success ? data.message : '匯入失敗: ' + data.error)
            if (data.success) {
                setRows(null)
                setUrl('')
                setText('')
                onImported()
            }
        } catch (e) {
            console.error(e)
            alert('匯入請求失敗，請確認網路狀態')
        } finally {
            setBusy(false)
        }
    }

    const setZh = (cardNumber: string, value: string | null) =>
        setRows((prev) => prev?.map((r) => (r.cardNumber === cardNumber ? { ...r, nameZh: value || null } : r)) ?? null)
    // 有衝突的卡全部保留原本的 / 全部改用這次讀到的
    const setAllConflicts = (useIncoming: boolean) =>
        setRows(
            (prev) =>
                prev?.map((r) => (isZhConflict(r) ? { ...r, nameZh: useIncoming ? r.incomingZh : r.existing!.zh } : r)) ?? null
        )
    const conflictCount = rows?.filter(isZhConflict).length ?? 0

    const missingZh = rows?.filter((r) => !r.nameZh).length ?? 0
    const unknownRarities = [...new Set(rows?.flatMap((r) => r.unknownRarities) ?? [])]
    const tab = (m: 'url' | 'text', label: string) => (
        <button
            onClick={() => setMode(m)}
            className={`flex-1 text-xs py-1.5 rounded-lg font-bold border ${
                mode === m ? 'bg-slate-800 text-white border-slate-800' : 'bg-white text-slate-600 border-slate-200'
            }`}
        >
            {label}
        </button>
    )

    return (
        <section className="bg-white p-5 rounded-xl shadow-sm space-y-3 border border-slate-200">
            <h2 className="font-bold text-sm text-slate-700">📦 匯入卡表</h2>

            {!rows ? (
                <>
                    <div className="flex gap-2">
                        {tab('url', '🔗 wiki 網址')}
                        {tab('text', '📋 貼上文字 / JSON')}
                    </div>
                    {mode === 'url' ? (
                        <>
                            <input
                                value={url}
                                onChange={(e) => setUrl(e.target.value)}
                                placeholder={WIKI_EXAMPLE}
                                aria-label="遊戯王カードWiki 卡盒網址"
                                className="w-full text-sm border rounded-lg px-3 py-2 bg-gray-50"
                            />
                            <p className="text-[11px] text-gray-500">
                                貼上遊戯王カードWiki（yugioh-wiki.net）的卡盒頁面網址，會讀取「収録カードリスト」。
                                ＋1 再錄卡一起匯入、Token 不匯入；Overframe 當成獨立稀有度 OF。
                            </p>
                        </>
                    ) : (
                        <>
                            <textarea
                                rows={6}
                                value={text}
                                onChange={(e) => setText(e.target.value)}
                                placeholder={'IMPH-JP001 《太陽神の詩詠者－ヘルポエマー》 Rare\nIMPH-JP002 《太陽神の処刑人－マキュラ》 Super,Secret,Prismatic Secret'}
                                aria-label="卡表文字或 JSON"
                                className="w-full text-xs font-mono p-3 border rounded-lg bg-gray-50"
                            />
                            <p className="text-[11px] text-gray-500">
                                讀取網址失敗時，在瀏覽器打開 wiki 頁面，把收錄卡片清單複製貼上。也可以貼 JSON 陣列（例如 Gemini 整理的），
                                欄位名稱、稀有度寫法（Ultra、UR/SER…）會自動對應。
                            </p>
                        </>
                    )}
                    <label className="flex items-start gap-2 text-[11px] text-gray-600">
                        <input
                            type="checkbox"
                            checked={overwriteZh}
                            onChange={(e) => setOverwriteZh(e.target.checked)}
                            className="mt-0.5"
                        />
                        <span>
                            已有中文名的卡，改用這次讀到的中文名（不勾 = 保留原本的，例如手動修正過的譯名）。預覽時仍可逐張調整。
                        </span>
                    </label>
                    <button
                        onClick={preview}
                        disabled={busy || (mode === 'url' ? !url.trim() : !text.trim())}
                        className="w-full bg-slate-800 text-white py-2 rounded-lg font-bold text-xs disabled:opacity-50"
                    >
                        {busy ? '讀取中（含查詢中文卡名）...' : mode === 'url' ? '🔍 讀取並預覽' : '🔍 解析並預覽'}
                    </button>
                </>
            ) : (
                <>
                    {/* 預覽 */}
                    <div className="text-xs text-gray-600 space-y-1">
                        <p>
                            共 <strong className="text-gray-800">{rows.length}</strong> 張卡
                            {missingZh > 0 && <span className="text-gray-500">・{missingZh} 張沒有中文名（會顯示日文名，可在下方或之後補上）</span>}
                        </p>
                        {zhFailed && <p className="text-amber-700">⚠️ 中文卡名查詢失敗（百鴿暫時無法連線），可以稍後重新讀取，或直接匯入之後再補。</p>}
                        {conflictCount > 0 && (
                            <div className="flex flex-wrap items-center gap-2 bg-amber-50 border border-amber-200 rounded-lg px-2 py-1.5 text-amber-800">
                                <span className="flex-1 min-w-0">{conflictCount} 張卡已有中文名，和這次讀到的不同（下方黃底）</span>
                                <button onClick={() => setAllConflicts(false)} className="underline shrink-0">
                                    全部保留原本
                                </button>
                                <button onClick={() => setAllConflicts(true)} className="underline shrink-0">
                                    全部改用讀到的
                                </button>
                            </div>
                        )}
                        {unknownRarities.length > 0 && (
                            <p className="text-amber-700">⚠️ 不認得的稀有度（黃色）：{unknownRarities.join('、')}，會照原文建立，請確認是否正確。</p>
                        )}
                    </div>
                    <div className="max-h-96 overflow-y-auto border rounded-lg divide-y text-xs">
                        {rows.map((r) => (
                            <div key={r.cardNumber} className={`px-2 py-1.5 space-y-1 ${isZhConflict(r) ? 'bg-amber-50' : ''}`}>
                                <div className="flex items-center gap-2">
                                    <span className="text-gray-400 w-24 shrink-0">{r.cardNumber}</span>
                                    <span className="flex-1 min-w-0 scroll-line">{r.name}</span>
                                    <span className="flex flex-wrap gap-0.5 shrink-0 justify-end max-w-[40%]">
                                        {r.rarities.map((x) => (
                                            <span
                                                key={x}
                                                className={`px-1 rounded ${
                                                    r.unknownRarities.includes(x) ? 'bg-amber-100 text-amber-800' : 'bg-slate-100 text-slate-600'
                                                }`}
                                            >
                                                {x}
                                            </span>
                                        ))}
                                    </span>
                                </div>
                                <input
                                    value={r.nameZh ?? ''}
                                    onChange={(e) => setZh(r.cardNumber, e.target.value)}
                                    placeholder="中文卡名（沒有時顯示日文名）"
                                    aria-label={`${r.cardNumber} 中文卡名`}
                                    className={`w-full border rounded px-2 py-1 ${r.nameZh ? 'bg-white' : 'bg-gray-50'}`}
                                />
                                {isZhConflict(r) && (
                                    <div className="flex flex-wrap items-center gap-x-2 text-[11px] text-amber-800">
                                        <span>原本：{r.existing!.zh}</span>
                                        <span>讀到：{r.incomingZh}</span>
                                        {r.nameZh !== r.existing!.zh && (
                                            <button onClick={() => setZh(r.cardNumber, r.existing!.zh)} className="underline">
                                                改回原本
                                            </button>
                                        )}
                                        {r.nameZh !== r.incomingZh && (
                                            <button onClick={() => setZh(r.cardNumber, r.incomingZh)} className="underline">
                                                改用讀到的
                                            </button>
                                        )}
                                    </div>
                                )}
                            </div>
                        ))}
                    </div>
                    <div className="flex gap-2">
                        <button
                            onClick={() => setRows(null)}
                            disabled={busy}
                            className="flex-1 bg-slate-200 text-slate-800 py-2 rounded-lg font-bold text-xs disabled:opacity-50"
                        >
                            重新讀取
                        </button>
                        <button
                            onClick={handleImport}
                            disabled={busy}
                            className="flex-1 bg-slate-800 text-white py-2 rounded-lg font-bold text-xs disabled:opacity-50"
                        >
                            {busy ? '匯入中...' : `🚀 匯入 ${rows.length} 張卡`}
                        </button>
                    </div>
                    <p className="text-[10px] text-gray-400">
                        同卡號會更新卡名、補上新的稀有度（同一種稀有度換了寫法會沿用既有品項）；不會刪除既有的卡或稀有度。
                        中文名會照上方填的寫入，清空 = 改顯示日文名。
                    </p>
                </>
            )}
        </section>
    )
}
