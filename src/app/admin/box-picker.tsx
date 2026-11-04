'use client'

import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'

// 後台首頁的卡盒下拉選單（取代原生 <select>：原生選項太長時會換行或被截斷）
// - 選中的卡盒單行顯示，太長時以走馬燈來回顯示完整名稱
// - 展開的選項每個都是單行，太長時可以左右滑動
// - 點外面或按 Esc 收起

export type BoxOption = { value: string; label: string }

// 單行文字：放不下時來回平移（走馬燈）
function Marquee({ text }: { text: string }) {
    const boxRef = useRef<HTMLSpanElement>(null)
    const textRef = useRef<HTMLSpanElement>(null)
    const [shift, setShift] = useState(0)

    useLayoutEffect(() => {
        const box = boxRef.current
        const inner = textRef.current
        if (!box || !inner) return
        const measure = () => setShift(Math.max(0, inner.scrollWidth - box.clientWidth))
        measure()
        const ro = new ResizeObserver(measure)
        ro.observe(box)
        return () => ro.disconnect()
    }, [text])

    return (
        <span ref={boxRef} className="block overflow-hidden whitespace-nowrap">
            <span
                ref={textRef}
                className={`inline-block ${shift > 0 ? 'marquee-run' : ''}`}
                style={
                    shift > 0
                        ? ({
                              '--marquee-shift': `-${shift}px`,
                              // 每 40px 約 1 秒，最少 3 秒
                              '--marquee-duration': `${Math.max(3, shift / 40 + 2)}s`,
                          } as CSSProperties)
                        : undefined
                }
            >
                {text}
            </span>
        </span>
    )
}

export default function BoxPicker({
    id,
    value,
    options,
    onChange,
}: {
    id?: string
    value: string
    options: BoxOption[]
    onChange: (value: string) => void
}) {
    const [open, setOpen] = useState(false)
    const rootRef = useRef<HTMLDivElement>(null)
    const selected = options.find((o) => o.value === value)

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

    return (
        <div ref={rootRef} className="relative flex-1 min-w-0">
            <button
                id={id}
                type="button"
                aria-haspopup="listbox"
                aria-expanded={open}
                onClick={() => setOpen((v) => !v)}
                className="w-full flex items-center gap-2 text-sm border rounded-lg px-2 py-1.5 bg-gray-50 text-left"
            >
                <span className="flex-1 min-w-0">
                    <Marquee text={selected?.label ?? '請選擇卡盒'} />
                </span>
                <span className={`shrink-0 text-gray-400 text-xs transition-transform ${open ? 'rotate-180' : ''}`}>▼</span>
            </button>
            {open && (
                <ul
                    role="listbox"
                    aria-labelledby={id}
                    className="absolute z-20 left-0 right-0 mt-1 max-h-72 overflow-y-auto bg-white border rounded-lg shadow-lg divide-y text-sm"
                >
                    {options.map((o) => (
                        <li key={o.value} role="option" aria-selected={o.value === value}>
                            <button
                                type="button"
                                onClick={() => {
                                    onChange(o.value)
                                    setOpen(false)
                                }}
                                className={`w-full block scroll-line text-left px-3 py-2 ${
                                    o.value === value ? 'bg-slate-100 font-bold' : 'hover:bg-slate-50'
                                }`}
                            >
                                {o.label}
                            </button>
                        </li>
                    ))}
                </ul>
            )}
        </div>
    )
}
