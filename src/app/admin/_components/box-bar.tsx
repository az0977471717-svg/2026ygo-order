'use client'

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import { getBoxStatusBadge } from '@/lib/box/box-status'
import BoxList, { type BoxSummary } from './box-list'

// 卡盒功能頁頁首第一行的「目前卡盒」面板：大字代號、狀態、完整名稱，整塊是狀態色（跟狀態標籤同一套顏色）
// - 避免以為在 A 盒其實在 B 盒（例如匯錯卡表）
// - 點一下展開卡盒清單（可搜尋），選了直接換到另一盒的同一個功能頁，不用回後台首頁
// - 清單點開時才載入（/api/admin/boxes）

export type BoxInfo = Omit<BoxSummary, 'pendingReturns'>

// 「目前卡盒」面板的底色：狀態色（還沒載入時灰色）
export function currentBoxColor(box: BoxInfo | null | undefined) {
    return box ? getBoxStatusBadge(box, undefined, { forAdmin: true }).className : 'bg-slate-100 text-slate-800'
}

// 精簡版（一行）：大字代號、狀態、名稱（太長可左右滑）
function CompactBox({ code, box }: { code: string; box: BoxInfo | null | undefined }) {
    const badge = box ? getBoxStatusBadge(box, undefined, { forAdmin: true }) : null
    return (
        <span className="flex flex-1 min-w-0 items-center gap-2">
            <span className="text-lg font-black tracking-wide leading-tight">{code}</span>
            {badge && <span className="shrink-0 text-[10px] font-bold px-1.5 py-0.5 rounded bg-white/70">{badge.label}</span>}
            <span className="min-w-0 text-xs font-medium scroll-line opacity-80">{box?.name}</span>
        </span>
    )
}

// 「目前卡盒」面板的內容：小字「目前卡盒」、大字代號、狀態、名稱，children 接在名稱下面（後台首頁放截單時間與訂購統計）
// 卡盒功能頁頁首（BoxBar）與後台首頁共用；外框與底色（currentBoxColor）由呼叫端決定。全部用 span，才能放在按鈕裡
// box：undefined = 載入中、null = 找不到
export function CurrentBox({ code, box, children }: { code: string; box: BoxInfo | null | undefined; children?: ReactNode }) {
    const badge = box ? getBoxStatusBadge(box, undefined, { forAdmin: true }) : null
    return (
        <span className="block flex-1 min-w-0">
            <span className="block text-[10px] font-bold opacity-70">目前卡盒</span>
            <span className="flex items-center gap-2">
                <span className="text-3xl font-black tracking-wide leading-tight">{code}</span>
                {badge && <span className="text-xs font-bold px-1.5 py-0.5 rounded bg-white/70">{badge.label}</span>}
            </span>
            <span className="block text-sm font-medium scroll-line">{box ? box.name : box === null ? '找不到此卡盒' : ' '}</span>
            {children}
        </span>
    )
}

// compact：頁首往下捲、完整面板捲出畫面後，固定在上方的那一行（代號・狀態・名稱・切換），點了一樣能切換卡盒
export default function BoxBar({
    code,
    seg,
    box,
    compact = false,
}: {
    code: string
    seg: string
    box: BoxInfo | null | undefined
    compact?: boolean
}) {
    const router = useRouter()
    const [open, setOpen] = useState(false)
    const [boxes, setBoxes] = useState<BoxSummary[] | null>(null)
    const [error, setError] = useState('')
    const rootRef = useRef<HTMLDivElement>(null)

    useEffect(() => {
        if (!open) return
        const onPointer = (e: PointerEvent) => {
            if (!rootRef.current?.contains(e.target as Node)) setOpen(false)
        }
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') setOpen(false)
        }
        document.addEventListener('pointerdown', onPointer)
        document.addEventListener('keydown', onKey)
        return () => {
            document.removeEventListener('pointerdown', onPointer)
            document.removeEventListener('keydown', onKey)
        }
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
                title="點一下切換卡盒"
                className={`w-full flex items-center text-left ring-white/60 hover:ring-white ${currentBoxColor(box)} ${
                    compact ? 'gap-2 rounded-lg px-2.5 py-1 ring-1' : 'gap-3 rounded-xl px-3 py-2 ring-2'
                }`}
            >
                {compact ? <CompactBox code={code} box={box} /> : <CurrentBox code={code} box={box} />}
                <span className="shrink-0 text-xs font-bold bg-white/70 rounded px-2 py-1">
                    切換 <span className={`inline-block transition-transform ${open ? 'rotate-180' : ''}`}>▼</span>
                </span>
            </button>
            {open && (
                <div className="absolute z-30 left-0 top-full mt-2 w-[min(28rem,calc(100vw-2rem))] bg-white text-gray-800 rounded-xl shadow-xl border p-3 space-y-2">
                    <p className="text-xs font-bold text-slate-600">切換卡盒（留在同一個功能頁）</p>
                    {error ? (
                        <p className="text-xs text-red-600">{error}</p>
                    ) : boxes ? (
                        <BoxList
                            boxes={boxes}
                            value={code}
                            autoFocus
                            listClassName="max-h-[60vh]"
                            onSelect={(c) => {
                                setOpen(false)
                                if (c !== code) router.push(`/admin/${seg}/${encodeURIComponent(c)}`)
                            }}
                        />
                    ) : (
                        <p className="text-xs text-gray-400 py-2">載入中...</p>
                    )}
                </div>
            )}
        </div>
    )
}
