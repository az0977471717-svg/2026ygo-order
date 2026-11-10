'use client'

import { useEffect, useState } from 'react'
import { MAX_MAINTENANCE_MESSAGE, loadMaintenance, type MaintenanceStatus } from '@/lib/core/maintenance-status'
import { MAINTENANCE_CHANGED_EVENT } from './maintenance-banner'

// 後台首頁的「系統維護」開關（緊急煞車：發現異常、部署新版本、直接修資料時才開；一般配卡、改價不需要）
// 開啟後只有已核准的管理員能使用，其他人每一頁都看到「系統維護中」、無法下單 / 結帳 / 退卡
// 事前公告（幾點到幾點）在群組發；這裡的說明會顯示在維護畫面上
// 區塊的 id 給維護中橫幅的「前往關閉」連結跳過來（/admin#maintenance）
export const MAINTENANCE_SECTION_ID = 'maintenance'

export default function MaintenanceToggle() {
    const [status, setStatus] = useState<MaintenanceStatus | null>(null)
    const [message, setMessage] = useState('')
    const [busy, setBusy] = useState(false)

    useEffect(() => {
        loadMaintenance().then((s) => {
            setStatus(s)
            // 從橫幅的「前往關閉」過來：區塊要等狀態載入後才出現，出現後再捲過去
            if (window.location.hash === `#${MAINTENANCE_SECTION_ID}`) {
                requestAnimationFrame(() => document.getElementById(MAINTENANCE_SECTION_ID)?.scrollIntoView({ block: 'center' }))
            }
        })
    }, [])

    const toggle = async (on: boolean) => {
        const text = message.trim()
        const confirmText = on
            ? `確定開啟維護模式？\n\n開啟後數秒內，除了管理員以外的人都會看到「系統維護中」，無法下單、結帳、退卡。` +
              `\n已登入的會員不會被登出，維護結束後重新整理即可繼續使用。` +
              (text ? `\n\n維護說明：${text}` : '')
            : '確定關閉維護模式？\n關閉後所有會員可以正常使用。'
        if (!confirm(confirmText)) return
        setBusy(true)
        try {
            const res = await fetch('/api/admin/maintenance', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ on, message: text }),
            })
            const data = await res.json()
            alert(data.success ? data.message : '切換失敗: ' + data.error)
            if (data.success) {
                setMessage('')
                setStatus(await loadMaintenance())
                window.dispatchEvent(new Event(MAINTENANCE_CHANGED_EVENT))
            }
        } catch (e) {
            console.error(e)
            alert('切換請求失敗，請確認網路狀態')
        } finally {
            setBusy(false)
        }
    }

    if (!status) return null

    return (
        <section
            id={MAINTENANCE_SECTION_ID}
            className={`p-4 rounded-xl border space-y-2 scroll-mt-20 ${status.maintenance ? 'bg-amber-50 border-amber-300' : 'bg-white border-slate-200'}`}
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
                    <button
                        onClick={() => toggle(false)}
                        disabled={busy}
                        className="w-full bg-emerald-600 text-white py-2 rounded-lg font-bold text-xs disabled:opacity-50"
                    >
                        {busy ? '處理中...' : '結束維護，開放使用'}
                    </button>
                </>
            ) : (
                <>
                    <p className="text-[11px] text-gray-500">
                        整個網站暫停，除了管理員以外的人都會看到「系統維護中」。發現系統異常、部署新版本、直接修資料時才需要開；
                        一般的配卡、定價、改價不需要（只想暫停某一盒，用卡盒設定的截止時間或剩卡加購開關）。事前請在群組公告時間。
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
                        className="w-full bg-white border border-amber-500 text-amber-700 py-2 rounded-lg font-bold text-xs hover:bg-amber-50 disabled:opacity-50"
                    >
                        {busy ? '處理中...' : '開啟維護模式'}
                    </button>
                </>
            )}
        </section>
    )
}
