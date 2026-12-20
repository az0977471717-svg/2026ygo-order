'use client'

import { useEffect, useRef, useState } from 'react'
import { useLeaveGuard } from '@/app/admin/_components/use-leave-guard'
import { BoxTask, isBusyInfo } from '@/app/admin/_components/box-task'
import { busyWho } from '@/lib/box/box-busy-rules'
import { ask, notify } from '@/app/_components/dialog'
import { uploadCardImage } from './card-image'
import { applyYugipediaNames, type RenamedCard } from './yugipedia-names'

// 「補參考卡圖」：一鍵補群友卡盒頁的參考卡圖（來源 Yugipedia：日文卡面、是這一盒的版本，沒有浮水印）
// - 只處理還沒有卡圖的卡；不會寫到露天實卡照（露天導出時可選擇拿卡圖補沒拍照的品項）
// - 先一次查好整盒的圖片網址（/api/admin/boxes/[code]/reference-images，批次查詢，十幾個請求）
// - 卡圖只看卡號：Yugipedia 這個卡號的日文卡名和卡表不同時不補，結束後醒目列出「卡號與卡名不符」，提醒檢查卡表
//   （卡表卡號排錯時，補進來的會是正確卡號那張卡的圖，看起來像卡圖放錯）
//   結束時另外跳視窗說明，卡片列表也在那幾張卡標出原因（onMismatch）
//   視窗會問要不要「套用 Yugipedia 的卡名」（/api/admin/boxes/[code]/reference-names）：
//   日文卡名改成 Yugipedia 的、中文卡名重新查（查不到清空），再自動重新補圖；有人訂的卡不改，稀有度不動
// - 再一張一張：伺服器代抓原圖 → 瀏覽器縮圖轉 JPEG → 存成卡圖（同手動上傳的流程，只補空的）
//   一次一張、每張之間停 1 秒，不對外部網站一次發太多請求；畫面顯示進度條，可以中途停止
// - 對方網站拒絕（429 / 403 / 5xx）或伺服器設定問題就整批停下；個別圖片失敗只略過那張
// - 預購中的卡多半已有發售前公開的圖（可能和實卡有出入），沒有的結束後列出，可以手動上傳

const GAP_MS = 1000

type Item = { cardId: number; cardNumber: string; url: string }
type Miss = { cardNumber: string; reason: string }
// 卡號與卡名不符：name 是卡表的日文卡名、yugipediaName 是 Yugipedia 上這個卡號的；ordered：已經有人訂（不能套用）
type Mismatch = Miss & { cardId: number; name: string; yugipediaName: string; ordered: boolean }
// remaining：中途停下時還沒處理到的張數（之後再按一次會從這些繼續）
// hint：停下時的下一步說明（沒有 = Yugipedia 拒絕時的「隔半小時再按」）
type Result = { filled: number; skipped: number; notFound: Miss[]; mismatch: Mismatch[]; failed: string | null; stopped: boolean; remaining: number; hint?: string }

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const LIST_MAX = 10
const more = (n: number) => (n > LIST_MAX ? `\n…等 ${n} 張` : '')

export default function ReferenceFill({
    code,
    missing,
    disabled,
    onFilled,
    onMismatch,
    onRenamed,
    onRunningChange,
}: {
    code: string
    missing: number // 還沒有卡圖的卡數
    disabled: boolean
    onFilled: (cardId: number, imageUrl: string) => void
    onMismatch: (list: Miss[]) => void
    onRenamed: (cards: RenamedCard[]) => void // 套用 Yugipedia 卡名後，更新卡片列表的卡名
    onRunningChange?: (running: boolean) => void // 補圖中：這頁其他操作先鎖住（settings）
}) {
    const [phase, setPhase] = useState<'idle' | 'planning' | 'running'>('idle')
    const [done, setDone] = useState(0)
    const [total, setTotal] = useState(0)
    const [current, setCurrent] = useState('')
    const [result, setResult] = useState<Result | null>(null)
    const stopRef = useRef(false)
    // 查詢 Yugipedia 清單中（planning）按停止：中斷這次請求，不再等結果（伺服器那邊跑完就丟掉）
    const planAbort = useRef<AbortController | null>(null)
    // 離開這頁而停下：結束時不再跳視窗（人已經在別頁了）
    const leftRef = useRef(false)
    // 補圖期間向伺服器登記「這台正在補」：其他裝置暫時不能改這盒的型錄和卡片（box-task / lib/box/box-busy）
    const taskRef = useRef<BoxTask | null>(null)
    const endTask = () => {
        taskRef.current?.end()
        taskRef.current = null
    }
    const running = phase !== 'idle'
    useEffect(() => onRunningChange?.(running), [running, onRunningChange])
    // 卸載時一定解鎖（不然設定頁會一直鎖著）
    const reportRef = useRef(onRunningChange)
    useEffect(() => {
        reportRef.current = onRunningChange
    })
    useEffect(() => () => reportRef.current?.(false), [])
    // 補圖中離開這頁就停（use-leave-guard）：點連結先問；上一頁 / 關分頁直接停，已補的保留
    useLeaveGuard(
        running,
        () => ({
            title: '補參考卡圖還沒做完',
            message:
                (phase === 'planning' ? '正在整理清單…離開這頁會停止補圖：\n' : `現在補到 ${done} / ${total} 張。離開這頁會停止補圖：\n`) +
                '・已補的會保留\n・之後回來再按一次「補參考卡圖」，會從還沒圖的繼續',
        }),
        () => {
            leftRef.current = true
            stopRef.current = true
            planAbort.current?.abort()
            endTask()
        }
    )

    const finish = async (r: Result) => {
        // 先結束登記：後面的視窗可能開很久，不讓其他裝置一直等
        endTask()
        setPhase('idle')
        setCurrent('')
        setResult(r)
        if (leftRef.current) return
        if (r.mismatch.length > 0 && !r.failed) await offerYugipediaNames(r.mismatch)
        if (r.failed)
            await notify(
                `${r.failed}

已補好的 ${r.filled} 張會保留` +
                    (r.remaining > 0
                        ? `，還有 ${r.remaining} 張沒補。
${r.hint ?? '請隔半小時以上再按一次「補參考卡圖」，會從還沒補的繼續；急用的卡可以先手動上傳。'}`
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
        await run()
    }

    // 不符的卡：問要不要套用 Yugipedia 的卡名，套用後重新補圖
    const offerYugipediaNames = async (list: Mismatch[]) => {
        const applicable = list.filter((m) => !m.ordered && m.yugipediaName)
        const ordered = list.filter((m) => m.ordered)
        const head = `有 ${list.length} 張卡沒補參考卡圖：Yugipedia 上這些卡號的卡名和卡表不一樣，通常是卡表的卡號排錯。`
        const orderedText =
            ordered.length > 0
                ? `\n\n已經有人訂的 ${ordered.length} 張不能自動改（改卡名等於換成另一張卡），請手動處理：\n` +
                  ordered
                      .slice(0, LIST_MAX)
                      .map((m) => `${m.cardNumber}：${m.reason}`)
                      .join('\n') +
                  more(ordered.length)
                : ''
        if (applicable.length === 0) {
            await notify(`${head}${orderedText}\n\n請對照官方卡表修正卡號或卡名後，再按一次「補參考卡圖」；卡片列表也會在這幾張卡標出原因。`, {
                title: '卡號與卡名不符',
            })
            return
        }
        const ok = await ask(
            `${head}\n\n要把這 ${applicable.length} 張的日文卡名改成 Yugipedia 的，再重新補圖嗎？\n` +
                applicable
                    .slice(0, LIST_MAX)
                    .map((m) => `${m.cardNumber}：${m.name} → ${m.yugipediaName}`)
                    .join('\n') +
                more(applicable.length) +
                '\n\n・中文卡名會用新卡名重新查，查不到就清空（顯示日文名），之後可以手動補\n' +
                '・稀有度不會改，請對照官方卡表確認\n' +
                '・套用後卡號會和 Yugipedia 一致；原本寫在這些卡號的卡如果因此不見了，請用「匯入卡表」補上' +
                orderedText,
            { title: '卡號與卡名不符', confirmText: '套用並補圖', cancelText: '先不要' }
        )
        if (!ok) return
        // 改卡名到重新補圖之間也算進行中（這頁其他操作繼續鎖著）
        setPhase('planning')
        const renamed = await applyYugipediaNames(code, applicable, '，接著重新補圖')
        if (!renamed) return setPhase('idle')
        onRenamed(renamed)
        await run()
    }

    // 查網址、一張一張補（start 確認後、套用 Yugipedia 卡名後都會呼叫）
    const run = async () => {
        stopRef.current = false
        leftRef.current = false
        setResult(null)
        setPhase('planning')
        const r: Result = { filled: 0, skipped: 0, notFound: [], mismatch: [], failed: null, stopped: false, remaining: 0 }
        const retryLater = '等那邊做完再按一次「補參考卡圖」，會從還沒圖的繼續。'

        // 登記這台正在補；別台正在補或匯入就不開始
        try {
            const t = await BoxTask.start(code, 'FILL_IMAGES')
            if (isBusyInfo(t)) {
                setPhase('idle')
                await notify(`這盒正在由 ${busyWho(t)} 處理，同一時間只能有一台在補圖或匯入。\n${retryLater}`, { title: '補參考卡圖' })
                return
            }
            taskRef.current = t
        } catch (e) {
            return finish({ ...r, failed: e instanceof Error ? e.message : '請確認網路狀態', remaining: missing, hint: '請確認網路後再按一次。' })
        }

        let items: Item[]
        try {
            planAbort.current = new AbortController()
            const data = await fetch(`/api/admin/boxes/${encodeURIComponent(code)}/reference-images`, {
                method: 'POST',
                signal: planAbort.current.signal,
            }).then((res) => res.json())
            if (!data.success) return finish({ ...r, failed: data.error, remaining: missing })
            items = data.items
            r.notFound.push(...(data.notFound as Miss[]))
            r.mismatch.push(...((data.mismatch ?? []) as Mismatch[]))
            onMismatch(r.mismatch)
        } catch {
            if (stopRef.current) return finish({ ...r, stopped: true, remaining: missing })
            return finish({ ...r, failed: '查詢請求失敗，請確認網路狀態', remaining: missing })
        } finally {
            planAbort.current = null
        }
        if (stopRef.current) return finish({ ...r, stopped: true, remaining: missing })

        setPhase('running')
        setDone(0)
        setTotal(items.length)
        for (let i = 0; i < items.length; i++) {
            if (stopRef.current) {
                r.stopped = true
                r.remaining = items.length - i
                break
            }
            // 這台太久沒回報（例如手機螢幕關掉超過 1 分鐘），其他裝置可能已經接手：停下
            const task = taskRef.current
            task?.setProgress(`${i} / ${items.length}`)
            if (task && !(await task.check())) {
                r.failed = '這台太久沒回應（例如手機螢幕關掉超過 1 分鐘），補圖先停下'
                r.remaining = items.length - i
                r.hint = '再按一次「補參考卡圖」，會從還沒圖的繼續。'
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
                    const url = await uploadCardImage(it.cardId, await res.blob(), 'yugipedia', code)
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
                        {(
                            <button
                                onClick={() => {
                                    stopRef.current = true
                                    planAbort.current?.abort()
                                }}
                                className="text-red-600 underline"
                            >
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
