'use client'

import { useEffect, useState } from 'react'
import { MAX_MAINTENANCE_MESSAGE, loadMaintenance, type MaintenanceStatus } from '@/lib/core/maintenance-status'
import { MAINTENANCE_CHANGED_EVENT } from './maintenance-banner'
import { ask, notify } from '@/app/_components/dialog'

// 系統分頁（/admin/system）的「系統維護」開關（緊急煞車：發現異常、部署新版本、直接修資料時才開；一般配卡、改價不需要）
// 開啟後只有已核准的管理員能使用，其他人每一頁都看到「系統維護中」、無法下單 / 結帳 / 退卡
// 事前公告（幾點到幾點）在群組發；這裡的說明會顯示在維護畫面上

export default function MaintenanceToggle() {
    // undefined = 載入中；null = 載入失敗
    const [status, setStatus] = useState<MaintenanceStatus | null | undefined>(undefined)
    const [message, setMessage] = useState('')
    const [busy, setBusy] = useState(false)

    const reload = async () => {
        setStatus(undefined)
        const next = await loadMaintenance()
        setStatus(next)
        if (next?.maintenance) setMessage(next.message ?? '')
    }

    useEffect(() => {
        let ignore = false
        loadMaintenance().then((next) => {
            if (ignore) return
            setStatus(next)
            if (next?.maintenance) setMessage(next.message ?? '')
        })
        return () => {
            ignore = true
        }
    }, [])

    const toggle = async (on: boolean, isUpdateMessage = false) => {
        const text = message.trim()
        const confirmText = isUpdateMessage
            ? `確定更新維護說明？${text ? `\n\n新的說明：${text}` : '\n\n（將清空維護說明）'}`
            : on
              ? `確定開啟維護模式？\n\n開啟後數秒內，除了管理員以外的人都會看到「系統維護中」，無法下單、結帳、退卡。` +
                `\n已登入的會員不會被登出，維護結束後重新整理即可繼續使用。` +
                (text ? `\n\n維護說明：${text}` : '')
              : '確定關閉維護模式？\n關閉後所有會員可以正常使用。'
        if (
            !(await ask(confirmText, {
                title: isUpdateMessage ? '更新維護說明' : on ? '開啟全站維護模式' : '結束維護並恢復開放',
                danger: on && !isUpdateMessage,
                confirmText: isUpdateMessage ? '儲存說明' : on ? '開啟全站維護' : '恢復開放使用',
                cancelText: isUpdateMessage ? '先不更新' : on ? '先維持正常營運' : '繼續維護',
            }))
        )
            return
        setBusy(true)
        try {
            const res = await fetch('/api/admin/maintenance', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ on, message: text }),
            })
            const data = await res.json()
            await notify(
                data.success ? (isUpdateMessage ? '已更新維護說明' : data.message) : data.error,
                data.success ? {} : { title: '切換失敗' }
            )
            if (data.success) {
                const fresh = await loadMaintenance()
                setStatus(fresh)
                setMessage(fresh?.maintenance ? (fresh.message ?? '') : '')
                window.dispatchEvent(new Event(MAINTENANCE_CHANGED_EVENT))
            }
        } catch (e) {
            console.error(e)
            await notify('切換請求失敗，請確認網路狀態', { title: '切換失敗' })
        } finally {
            setBusy(false)
        }
    }

    if (status === undefined) {
        return <section className="p-4 rounded-xl border bg-white border-slate-200 text-xs text-gray-400">載入系統維護狀態中...</section>
    }
    if (status === null) {
        return (
            <section className="p-4 rounded-xl border bg-red-50 border-red-200 flex items-center justify-between gap-2 text-xs text-red-700">
                <span>無法讀取系統維護狀態，請確認網路連線</span>
                <button type="button" onClick={reload} className="shrink-0 bg-white border border-red-300 px-3 py-1 rounded font-bold">
                    重試
                </button>
            </section>
        )
    }

    return (
        <section
            className={`p-4 rounded-xl border space-y-2 ${status.maintenance ? 'bg-amber-50 border-amber-300' : 'bg-white border-slate-200'}`}
        >
            <div className="flex items-center justify-between gap-2">
                <h2 className="font-bold text-sm text-slate-700">🛠️ 系統維護</h2>
                <span className={`text-xs font-bold ${status.maintenance ? 'text-amber-700' : 'text-emerald-700'}`}>
                    {status.maintenance ? '維護中' : '正常營運'}
                </span>
            </div>
            {status.maintenance ? (
                <>
                    <p className="text-xs text-gray-600">
                        {status.since && `${new Date(status.since).toLocaleString()} 開始・`}
                        只有管理員能使用。{status.message && `說明：${status.message}`}
                    </p>
                    <div className="flex gap-2">
                        <input
                            value={message}
                            onChange={(e) => setMessage(e.target.value.slice(0, MAX_MAINTENANCE_MESSAGE))}
                            placeholder="維護說明（選填，可直接修改更新）"
                            aria-label="維護說明"
                            className="flex-1 min-w-0 text-xs border rounded-lg px-3 py-2 bg-white"
                        />
                        <button
                            type="button"
                            onClick={() => toggle(true, true)}
                            disabled={busy}
                            className="shrink-0 bg-slate-800 hover:bg-slate-900 text-white px-3.5 py-2 rounded-lg font-bold text-xs disabled:opacity-50"
                        >
                            儲存說明
                        </button>
                    </div>
                    <button
                        onClick={() => toggle(false)}
                        disabled={busy}
                        className="w-full bg-emerald-600 hover:bg-emerald-700 text-white py-2.5 rounded-lg font-bold text-xs disabled:opacity-50"
                    >
                        {busy ? '處理中...' : '✓ 結束維護，恢復開放群友使用'}
                    </button>
                </>
            ) : (
                <>
                    <p className="text-[11px] text-gray-500">
                        整個網站暫停，除了管理員以外的人都會看到「系統維護中」。發現系統異常、部署新版本、直接修資料時才需要開；
                        一般的配卡、定價、改價不需要（只想暫停某一盒，用卡盒設定的截止時間或現貨加購開關）。事前請在群組公告時間。
                    </p>
                    <input
                        value={message}
                        onChange={(e) => setMessage(e.target.value.slice(0, MAX_MAINTENANCE_MESSAGE))}
                        placeholder="維護說明（選填，例：系統修正中，預計 22:00 結束）"
                        aria-label="維護說明"
                        className="w-full text-xs border rounded-lg px-3 py-2 bg-gray-50"
                    />
                    <button
                        onClick={() => toggle(true)}
                        disabled={busy}
                        className="w-full bg-white border border-red-300 text-red-700 py-2.5 rounded-lg font-bold text-xs hover:bg-red-50 disabled:opacity-50"
                    >
                        {busy ? '處理中...' : '🛑 開啟全站維護（暫停群友使用）'}
                    </button>
                </>
            )}
        </section>
    )
}
