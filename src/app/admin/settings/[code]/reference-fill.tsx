'use client'

import { useRef, useState } from 'react'
import { ask, notify } from '@/app/_components/dialog'
import { uploadCardImage } from './card-image'

// 「補參考卡圖」：一鍵補群友卡盒頁的參考卡圖（來源 Yugipedia：日文卡面、是這一盒的版本，沒有浮水印）
// - 只處理還沒有卡圖的卡；不會寫到露天實卡照（露天導出時可選擇拿卡圖補沒拍照的品項）
// - 先一次查好整盒的圖片網址（/api/admin/boxes/[code]/reference-images，批次查詢，十幾個請求）
// - 卡圖只看卡號：Yugipedia 這個卡號的日文卡名和卡表不同時不補，結束後醒目列出「卡號與卡名不符」，提醒檢查卡表
//   （卡表卡號排錯時，補進來的會是正確卡號那張卡的圖，看起來像卡圖放錯）
//   結束時另外跳視窗說明，卡片列表也在那幾張卡標出原因（onMismatch）
// - 再一張一張：伺服器代抓原圖 → 瀏覽器縮圖轉 JPEG → 存成卡圖（同手動上傳的流程，只補空的）
//   一次一張、每張之間停 1 秒，不對外部網站一次發太多請求；畫面顯示進度條，可以中途停止
// - 對方網站拒絕（429 / 403 / 5xx）或伺服器設定問題就整批停下；個別圖片失敗只略過那張
// - 預購中的卡多半已有發售前公開的圖（可能和實卡有出入），沒有的結束後列出，可以手動上傳

const GAP_MS = 1000

type Item = { cardId: number; cardNumber: string; url: string }
type Miss = { cardNumber: string; reason: string }
// remaining：中途停下時還沒處理到的張數（之後再按一次會從這些繼續）
type Result = { filled: number; skipped: number; notFound: Miss[]; mismatch: Miss[]; failed: string | null; stopped: boolean; remaining: number }

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

export default function ReferenceFill({
    code,
    missing,
    disabled,
    onFilled,
    onMismatch,
}: {
    code: string
    missing: number // 還沒有卡圖的卡數
    disabled: boolean
    onFilled: (cardId: number, imageUrl: string) => void
    onMismatch: (list: Miss[]) => void
}) {
    const [phase, setPhase] = useState<'idle' | 'planning' | 'running'>('idle')
    const [done, setDone] = useState(0)
    const [total, setTotal] = useState(0)
    const [current, setCurrent] = useState('')
    const [result, setResult] = useState<Result | null>(null)
    const stopRef = useRef(false)

    const finish = async (r: Result) => {
        setPhase('idle')
        setCurrent('')
        setResult(r)
        if (r.mismatch.length > 0 && !r.failed)
            await notify(
                `有 ${r.mismatch.length} 張卡沒補參考卡圖：Yugipedia 上這些卡號的卡名和卡表不一樣，通常是卡表的卡號排錯。\n\n` +
                    r.mismatch
                        .slice(0, 10)
                        .map((m) => `${m.cardNumber}：${m.reason}`)
                        .join('\n') +
                    (r.mismatch.length > 10 ? `\n…等 ${r.mismatch.length} 張` : '') +
                    '\n\n請對照官方卡表修正卡號或卡名後，再按一次「補參考卡圖」；卡片列表也會在這幾張卡標出原因。',
                { title: '卡號與卡名不符' }
            )
        if (r.failed)
            await notify(
                `${r.failed}

已補好的 ${r.filled} 張會保留` +
                    (r.remaining > 0
                        ? `，還有 ${r.remaining} 張沒補。
請隔半小時以上再按一次「補參考卡圖」，會從還沒補的繼續；急用的卡可以先手動上傳。`
                        : '。'),
                { title: '補參考卡圖停止' }
            )
    }

    const start = async () => {
        if (missing === 0) return
        if (
            !(await ask(
                `幫 ${missing} 張沒有卡圖的卡補參考卡圖？\n\n` +
                    '來源：Yugipedia 的日版卡圖（這一盒的版本，沒有浮水印）。\n' +
                    '只給群友卡盒頁參考，露天照片不受影響。\n' +
                    '預購中的卡用發售前公開的圖，可能和實卡有出入；查不到的會略過。\n' +
                    '卡號對到的卡名和卡表不同時不補（卡表可能排錯），結束後列出來。\n' +
                    '一次一張、大約每張 3 秒，可以中途停止。',
                { title: '補參考卡圖', confirmText: '開始' }
            ))
        )
            return
        stopRef.current = false
        setResult(null)
        setPhase('planning')
        const r: Result = { filled: 0, skipped: 0, notFound: [], mismatch: [], failed: null, stopped: false, remaining: 0 }

        let items: Item[]
        try {
            const data = await fetch(`/api/admin/boxes/${encodeURIComponent(code)}/reference-images`, { method: 'POST' }).then((res) => res.json())
            if (!data.success) return finish({ ...r, failed: data.error, remaining: missing })
            items = data.items
            r.notFound.push(...(data.notFound as Miss[]))
            r.mismatch.push(...((data.mismatch ?? []) as Miss[]))
            onMismatch(r.mismatch)
        } catch {
            return finish({ ...r, failed: '查詢請求失敗，請確認網路狀態', remaining: missing })
        }

        setPhase('running')
        setDone(0)
        setTotal(items.length)
        for (let i = 0; i < items.length; i++) {
            if (stopRef.current) {
                r.stopped = true
                r.remaining = items.length - i
                break
            }
            const it = items[i]
            setCurrent(it.cardNumber)
            try {
                const res = await fetch(`/api/admin/import/yugipedia-image?url=${encodeURIComponent(it.url)}`)
                if (!res.ok) {
                    const err = await res.json().catch(() => ({}))
                    // 對方網站拒絕：後面也會一樣，直接停
                    if (res.status === 503) {
                        r.failed = err.error ?? 'Yugipedia 暫時拒絕'
                        r.remaining = items.length - i
                        break
                    }
                    r.notFound.push({ cardNumber: it.cardNumber, reason: err.error ?? `圖片讀取失敗（HTTP ${res.status}）` })
                } else {
                    const url = await uploadCardImage(it.cardId, await res.blob(), 'yugipedia')
                    if (url) {
                        r.filled++
                        onFilled(it.cardId, url)
                    } else r.skipped++
                }
            } catch (e) {
                // 存圖失敗（例如沒設 R2）：後面也會一樣，直接停
                r.failed = `${it.cardNumber}：${e instanceof Error ? e.message : '請確認網路狀態'}`
                r.remaining = items.length - i
                break
            }
            setDone(i + 1)
            if (i < items.length - 1) await sleep(GAP_MS)
        }
        await finish(r)
    }

    const pct = total > 0 ? Math.round((done / total) * 100) : 0

    return (
        <div className="space-y-1.5">
            {phase === 'idle' && (
                <button
                    onClick={start}
                    disabled={disabled || missing === 0}
                    title={missing === 0 ? '每張卡都有卡圖了' : undefined}
                    className="text-xs px-2.5 py-1 rounded-lg border border-emerald-600 text-emerald-700 bg-white hover:bg-emerald-50 disabled:opacity-40"
                >
                    🖼️ 補參考卡圖（Yugipedia・{missing} 張沒圖）
                </button>
            )}
            {phase !== 'idle' && (
                <div className="border border-emerald-200 bg-emerald-50 rounded-lg p-2 space-y-1.5 text-xs" role="status" aria-live="polite">
                    <div className="flex items-center gap-2">
                        <span className="font-bold text-emerald-800">
                            {phase === 'planning' ? '查詢 Yugipedia 中...' : `補參考卡圖 ${done} / ${total}`}
                        </span>
                        <span className="flex-1 min-w-0 truncate text-gray-500">{current && `正在補 ${current}`}</span>
                        {phase === 'running' && (
                            <button onClick={() => (stopRef.current = true)} className="text-red-600 underline">
                                停止
                            </button>
                        )}
                    </div>
                    <div className="h-2 bg-white rounded-full overflow-hidden border border-emerald-200">
                        <div
                            className={`h-full bg-emerald-600 transition-all ${phase === 'planning' ? 'animate-pulse w-full opacity-30' : ''}`}
                            style={phase === 'running' ? { width: `${pct}%` } : undefined}
                        />
                    </div>
                </div>
            )}
            {result && phase === 'idle' && (
                <div className="border border-gray-200 bg-gray-50 rounded-lg p-2 text-xs space-y-1">
                    <p>
                        {result.stopped ? '已停止：' : result.failed ? '中途停止：' : '完成：'}補了 <b>{result.filled}</b> 張
                        {result.mismatch.length > 0 && `・卡號與卡名不符 ${result.mismatch.length} 張`}
                        {result.notFound.length > 0 && `・查不到 ${result.notFound.length} 張`}
                        {result.skipped > 0 && `・略過 ${result.skipped} 張（已有卡圖）`}
                        {result.remaining > 0 && `・還有 ${result.remaining} 張沒補（再按一次會從這些繼續）`}
                        <button onClick={() => setResult(null)} className="ml-2 text-gray-500 underline">
                            關閉
                        </button>
                    </p>
                    {result.mismatch.length > 0 && (
                        <details open className="border border-amber-300 bg-amber-50 rounded p-1.5">
                            <summary className="cursor-pointer font-bold text-amber-800">
                                ⚠️ 卡號與卡名不符 {result.mismatch.length} 張，沒有補圖：卡表的卡號可能排錯，請對照官方卡表檢查
                            </summary>
                            <ul className="mt-1 max-h-32 overflow-y-auto text-[11px] text-amber-900">
                                {result.mismatch.map((n) => (
                                    <li key={n.cardNumber}>
                                        {n.cardNumber}：{n.reason}
                                    </li>
                                ))}
                            </ul>
                        </details>
                    )}
                    {result.notFound.length > 0 && (
                        <details>
                            <summary className="cursor-pointer text-gray-600">查不到的卡（可以手動上傳）</summary>
                            <ul className="mt-1 max-h-32 overflow-y-auto text-[11px] text-gray-600">
                                {result.notFound.map((n) => (
                                    <li key={n.cardNumber}>
                                        {n.cardNumber}：{n.reason}
                                    </li>
                                ))}
                            </ul>
                        </details>
                    )}
                </div>
            )}
        </div>
    )
}
