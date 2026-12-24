'use client'

import { useEffect, useRef, useSyncExternalStore } from 'react'
import { usePathname } from 'next/navigation'

// 頁面自己畫的對話框，取代瀏覽器內建的 confirm() / alert()
// （內建視窗的標題列一定會顯示網站網址，例如「xxx.vercel.app 顯示」，群友容易覺得奇怪）
//
// 用法（任何 client 元件裡直接呼叫，不需要 Provider；<DialogHost /> 已放在根 layout）：
//   if (!(await ask('確定退卡？', { danger: true, confirmText: '退卡' }))) return
//   await notify('退卡成功')
//   await notify('退卡失敗: ...', { title: '操作失敗' })
// 同時有多個對話框時依序顯示

type AskOptions = {
    title?: string
    confirmText?: string
    cancelText?: string
    danger?: boolean // 危險操作（退卡、結帳等做了不能復原）：確定按鈕用紅色
}

type NotifyOptions = { title?: string }

type Entry =
    | { kind: 'ask'; message: string; options: AskOptions; resolve: (ok: boolean) => void; path: string }
    | { kind: 'notify'; message: string; options: NotifyOptions; resolve: () => void; path: string }

let queue: Entry[] = []
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((l) => l())
const subscribe = (l: () => void) => {
    listeners.add(l)
    return () => {
        listeners.delete(l)
    }
}
const current = () => queue[0] ?? null

function push(entry: Entry) {
    queue = [...queue, entry]
    emit()
}

function close(entry: Entry, ok: boolean) {
    queue = queue.filter((e) => e !== entry)
    emit()
    if (entry.kind === 'ask') entry.resolve(ok)
    else entry.resolve()
}

export function ask(message: string, options: AskOptions = {}): Promise<boolean> {
    return new Promise((resolve) => push({ kind: 'ask', message, options, resolve, path: normPath(window.location.pathname) }))
}

export function notify(message: string, options: NotifyOptions = {}): Promise<void> {
    return new Promise((resolve) => push({ kind: 'notify', message, options, resolve, path: normPath(window.location.pathname) }))
}

// 換頁（含手機左滑返回）時，舊頁面跳出的對話框一律關掉：確認框當成「取消」（不能疊在新頁上，按確定還去做舊頁的下單或結帳），
// 舊頁的提示也關掉（例：「已帶回選到一半的卡」不能跟到大廳）；要換頁前顯示的訊息都是 await notify 關掉後才換頁，不受影響
// 路徑比對前先解碼（卡盒代號可能有需要編碼的字，usePathname 與 location.pathname 的編碼不一定相同）
function normPath(p: string) {
    try {
        return decodeURIComponent(p)
    } catch {
        return p
    }
}
function dropStaleDialogs(path: string) {
    const stale = queue.filter((e) => e.path !== normPath(path))
    for (const e of stale) close(e, false)
}

export function DialogHost() {
    const entry = useSyncExternalStore(subscribe, current, () => null)
    const pathname = usePathname()
    useEffect(() => {
        dropStaleDialogs(pathname)
    }, [pathname])
    const confirmRef = useRef<HTMLButtonElement>(null)
    const cancelRef = useRef<HTMLButtonElement>(null)

    // 開啟時鎖背景捲動；一般確認聚焦「確定」，危險確認改聚焦「取消」防誤按 Enter；Esc = 取消
    useEffect(() => {
        if (!entry) return
        const isDanger = entry.kind === 'ask' && !!entry.options.danger
        ;(isDanger ? cancelRef.current : confirmRef.current)?.focus()
        const prevOverflow = document.body.style.overflow
        document.body.style.overflow = 'hidden'
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') close(entry, false)
        }
        window.addEventListener('keydown', onKey)
        return () => {
            document.body.style.overflow = prevOverflow
            window.removeEventListener('keydown', onKey)
        }
    }, [entry])

    if (!entry) return null
    const isAsk = entry.kind === 'ask'
    const danger = isAsk && entry.options.danger
    const title = entry.options.title ?? (isAsk ? '請確認' : null)

    return (
        <div
            className="fixed inset-0 z-50 bg-black/40 flex items-end sm:items-center justify-center px-4 pt-4 pb-[max(1rem,env(safe-area-inset-bottom))]"
            role={isAsk ? 'alertdialog' : 'dialog'}
            aria-modal="true"
            aria-labelledby={title ? 'app-dialog-title' : undefined}
            aria-describedby="app-dialog-message"
        >
            <div className="bg-white rounded-2xl shadow-xl w-full max-w-sm p-5 space-y-4 text-gray-800">
                {title && (
                    <h2 id="app-dialog-title" className={`font-bold ${danger ? 'text-red-700' : 'text-gray-800'}`}>
                        {danger && '⚠️ '}
                        {title}
                    </h2>
                )}
                <p id="app-dialog-message" className="text-sm whitespace-pre-line break-words max-h-[60vh] overflow-y-auto">
                    {entry.message}
                </p>
                <div className="flex gap-2">
                    {isAsk && (
                        <button
                            type="button"
                            ref={cancelRef}
                            onClick={() => close(entry, false)}
                            className={`flex-1 py-2.5 rounded-lg font-bold text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 ${
                                danger
                                    ? 'bg-slate-800 hover:bg-slate-900 text-white'
                                    : 'border border-gray-300 text-gray-700 hover:bg-gray-50'
                            }`}
                        >
                            {entry.options.cancelText ?? '取消'}
                        </button>
                    )}
                    <button
                        type="button"
                        ref={confirmRef}
                        onClick={() => close(entry, true)}
                        className={`flex-1 text-white py-2.5 rounded-lg font-bold text-sm ${
                            danger ? 'bg-red-600 hover:bg-red-700' : 'bg-emerald-600 hover:bg-emerald-700'
                        }`}
                    >
                        {isAsk ? (entry.options.confirmText ?? '確定') : '知道了'}
                    </button>
                </div>
            </div>
        </div>
    )
}
