'use client'

import { confirmLeave } from '@/app/admin/_components/use-leave-guard'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useRouter } from 'next/navigation'
import { boxChips } from '@/lib/box/box-sales'
import { isItemMode } from '@/lib/box/category'
import BoxList, { type BoxSummary } from './box-list'

// 卡盒功能頁頁首第一行的「目前卡盒」面板：大字代號、狀態、完整名稱，整塊是狀態色（跟狀態標籤同一套顏色）
// - 避免以為在 A 盒其實在 B 盒（例如匯錯卡表）
// - 點一下展開卡盒清單（可搜尋），選了直接換到另一盒的同一個功能頁，不用回後台首頁
//   （換到沒有單卡預購的卡盒時，預購的功能頁沒有東西，改到後台首頁那盒）
// - 清單點開時才載入（/api/admin/boxes）

export type BoxInfo = Omit<BoxSummary, 'pendingReturns'>

// 「目前卡盒」面板的底色：第一個進行中販售的狀態色（單卡預購優先；沒在賣、還沒載入時灰色）
export function currentBoxColor(box: BoxInfo | null | undefined) {
    return box ? boxChips(box)[0].className : 'bg-slate-100 text-slate-800'
}

function mergeChips<T extends { label: string }>(chips: T[]) {
    const out: (T & { count: number })[] = []
    for (const c of chips) {
        const same = out.find((x) => x.label === c.label)
        if (same) same.count++
        else out.push({ ...c, count: 1 })
    }
    return out
}

// 「目前卡盒」面板的內容：小字「目前卡盒」、大字代號、狀態、名稱，children 接在名稱下面（後台首頁放截單時間與訂購統計）
// 卡盒功能頁頁首（BoxBar）與後台首頁共用；外框與底色（currentBoxColor）由呼叫端決定。全部用 span，才能放在按鈕裡
// box：undefined = 載入中、null = 找不到
// 狀態標籤在代號下面自己一行（放不下換行）。在頁首裡會跟著捲動逐步收合（--p，見 globals.css 的 scroll-collapse）：
// 「目前型錄」、標籤、名稱那幾行收起來、代號縮小，第一個標籤（其他寫 +N）與名稱改接在代號後面（scroll-reveal）；後台首頁沒有 --p，維持完整的樣子
export function CurrentBox({ code, box, children }: { code: string; box: BoxInfo | null | undefined; children?: ReactNode }) {
    // 每個進行中的販售一個標籤（例：剩卡加購＋露天上架中）；同樣的合併成「露天上架中 ×2」（舊資料可能同時有兩次露天上架），不會撐爆一行
    const chips = box ? mergeChips(boxChips(box)) : []
    const itemMode = isItemMode(box)
    const name = box ? box.name : box === null ? '找不到此項目' : ' '
    // 周邊型錄的代號是系統自動給的（ITEM、ITEM-2…），大字改放名稱，下面不再重複名稱
    const title = itemMode && box ? box.name : code
    return (
        <span className="block flex-1 min-w-0">
            <span data-collapse className="block text-[10px] font-bold opacity-70 scroll-collapse">
                {itemMode ? '目前周邊型錄' : '目前型錄'}
            </span>
            <span className="flex items-center gap-2 min-w-0">
                <span
                    className={`font-black tracking-wide leading-tight header-anim ${itemMode ? 'min-w-0 overflow-hidden [overflow-wrap:anywhere]' : ''}`}
                    style={{
                        fontSize: `calc(${itemMode ? 24 : 30}px - ${itemMode ? 8 : 12}px * var(--p, 0))`,
                        // 周邊型錄名稱：展開時最多兩行，收合（--p = 1）時一行，超過用「…」
                        ...(itemMode ? { display: '-webkit-box', WebkitBoxOrient: 'vertical', WebkitLineClamp: 'calc(2 - var(--p, 0))' as unknown as number } : {}),
                    }}
                >
                    {title}
                </span>
                {/* 收成一行時：只放第一個標籤（其他寫 +N）與名稱 */}
                <span className={`${itemMode ? 'shrink-0' : 'min-w-0'} flex items-center gap-1.5 text-xs font-medium scroll-reveal`}>
                    {chips[0] && (
                        <span className="shrink-0 font-bold px-1.5 py-0.5 rounded bg-white/70">
                            {chips[0].label}
                            {chips[0].count > 1 && ` ×${chips[0].count}`}
                            {chips.length > 1 && ` +${chips.length - 1}`}
                        </span>
                    )}
                    {!itemMode && <span className="min-w-0 truncate">{name}</span>}
                </span>
            </span>
            {/* 狀態標籤自己一行，放不下換行（不跟代號擠在一起） */}
            {chips.length > 0 && (
                <span data-collapse className="flex flex-wrap gap-1 scroll-collapse">
                    {chips.map((c, i) => (
                        <span key={i} className="text-xs font-bold px-1.5 py-0.5 rounded bg-white/70 whitespace-nowrap">
                            {c.label}
                            {c.count > 1 && ` ×${c.count}`}
                        </span>
                    ))}
                </span>
            )}
            {!itemMode && (
                <span data-collapse className="block text-sm font-medium scroll-line scroll-collapse">
                    {name}
                </span>
            )}
            {children}
        </span>
    )
}

// 頁首往下捲時面板逐步變成一行（代號・狀態・名稱・切換），任何時候點了都能切換卡盒
export default function BoxBar({ code, seg, box }: { code: string; seg: string; box: BoxInfo | null | undefined }) {
    const router = useRouter()
    const [open, setOpen] = useState(false)
    const [boxes, setBoxes] = useState<BoxSummary[] | null>(null)
    const [error, setError] = useState('')
    const rootRef = useRef<HTMLDivElement>(null)

    useEffect(() => {
        if (!open) return
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') setOpen(false)
        }
        document.addEventListener('keydown', onKey)
        return () => document.removeEventListener('keydown', onKey)
    }, [open])

    const toggle = async () => {
        const next = !open
        setOpen(next)
        if (!next || boxes) return
        try {
            const data = await fetch('/api/admin/boxes').then((r) => r.json())
            if (data.success) setBoxes(data.boxes)
            else setError(data.error)
        } catch (e) {
            console.error(e)
            setError('卡盒清單載入失敗，請確認網路狀態')
        }
    }

    return (
        <div ref={rootRef} className="relative flex-1 min-w-0">
            <button
                type="button"
                onClick={toggle}
                aria-expanded={open}
                aria-haspopup="listbox"
                title="點一下切換卡盒或周邊"
                className={`w-full flex items-center gap-3 text-left ring-2 ring-white/60 hover:ring-white header-anim ${currentBoxColor(box)}`}
                // 內距與圓角跟著收合進度縮小
                style={{
                    padding: 'calc(8px - 4px * var(--p, 0)) calc(12px - 2px * var(--p, 0))',
                    borderRadius: 'calc(12px - 4px * var(--p, 0))',
                }}
            >
                <CurrentBox code={code} box={box} />
                <span className="shrink-0 text-xs font-bold bg-white/70 rounded px-2 py-1">
                    切換 <span className={`inline-block transition-transform ${open ? 'rotate-180' : ''}`}>▼</span>
                </span>
            </button>
            {open &&
                typeof document !== 'undefined' &&
                createPortal(
                    <div
                        className="fixed inset-0 z-40 bg-black/50 flex flex-col sm:items-center sm:justify-center sm:p-4"
                        role="dialog"
                        aria-modal="true"
                        aria-label="切換卡盒或周邊"
                        onClick={(e) => {
                            if (e.target === e.currentTarget) setOpen(false)
                        }}
                    >
                        <div className="bg-white text-gray-800 w-full h-dvh sm:h-auto sm:max-h-[85dvh] sm:max-w-md sm:rounded-2xl shadow-2xl flex flex-col overflow-hidden">
                            <div className="flex items-center justify-between gap-2 px-4 py-3 border-b bg-slate-50 shrink-0">
                                <p className="text-sm font-black text-slate-800">切換卡盒 / 周邊</p>
                                <button
                                    type="button"
                                    onClick={() => setOpen(false)}
                                    aria-label="關閉切換"
                                    className="w-9 h-9 rounded-lg bg-slate-200 text-slate-700 font-bold text-sm flex items-center justify-center"
                                >
                                    ✕
                                </button>
                            </div>
                            <div className="p-4 flex-1 overflow-y-auto">
                                {error ? (
                                    <p className="text-xs text-red-600">{error}</p>
                                ) : boxes ? (
                                    <BoxList
                                        boxes={boxes}
                                        value={code}
                                        listClassName="max-h-none"
                                        onSelect={async (c) => {
                                            setOpen(false)
                                            if (c === code) return
                                            // 這頁有進行中的長時間操作（補參考卡圖等）：先問（use-leave-guard）
                                            if (!(await confirmLeave())) return
                                            // 沒有單卡預購的卡盒只有卡盒設定與露天：其他功能頁（預購的）改回後台首頁的這盒
                                            const target = boxes.find((b) => b.code === c)
                                            const preorderOnly = seg !== 'settings' && seg !== 'ruten'
                                            router.push(
                                                target?.kind !== 'PREORDER' && preorderOnly
                                                    ? `/admin?box=${encodeURIComponent(c)}`
                                                    : `/admin/${seg}/${encodeURIComponent(c)}`
                                            )
                                        }}
                                    />
                                ) : (
                                    <p className="text-xs text-gray-400 py-4 text-center">載入中...</p>
                                )}
                            </div>
                        </div>
                    </div>,
                    document.body
                )}
        </div>
    )
}
