'use client'

import { useState } from 'react'
import { ask, notify } from '@/app/_components/dialog'

// 群內剩卡加購開關（公布配卡後；卡盒設定頁、露天上架頁共用）
// 關閉：群友不能再自己買剩卡（例如剩卡轉上露天，避免兩邊重複賣出）；管理員代加不受影響
// 重新開放前提醒：露天賣掉的卡要先到開盒配卡調低開出張數，否則群友可能買到已賣掉的卡

export async function setLeftoverSale(code: string, open: boolean): Promise<boolean> {
    try {
        const res = await fetch(`/api/admin/boxes/${encodeURIComponent(code)}/leftover-sale`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ open }),
        })
        const data = await res.json()
        if (!data.success) {
            await notify('切換失敗: ' + data.error)
            return false
        }
        return true
    } catch (e) {
        console.error(e)
        await notify('切換請求失敗，請確認網路狀態')
        return false
    }
}

export default function LeftoverSaleToggle({
    code,
    closedAt,
    onChange,
}: {
    code: string
    closedAt: string | null
    onChange: () => void
}) {
    const [busy, setBusy] = useState(false)
    const closed = !!closedAt

    const toggle = async () => {
        const msg = closed
            ? '確定重新開放群內剩卡加購？\n\n⚠️ 如果剩卡已經在露天賣掉，請先到「開盒配卡」把開出張數調低（原因填「已在露天售出」），否則群友可能買到已經賣掉的卡。'
            : '確定關閉群內剩卡加購？\n\n群友將不能再自己買剩卡（卡盒頁顯示「剩卡已停止群內加購」），管理員仍可代加。之後可以重新開放。'
        if (!(await ask(msg))) return
        setBusy(true)
        try {
            if (await setLeftoverSale(code, closed)) onChange()
        } finally {
            setBusy(false)
        }
    }

    return (
        <div className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-xs ${closed ? 'bg-gray-50 border-gray-300' : 'bg-orange-50 border-orange-200'}`}>
            <span className="flex-1 min-w-0">
                群內剩卡加購：
                <strong className={closed ? 'text-gray-700' : 'text-orange-800'}>{closed ? '已關閉' : '開放中'}</strong>
                {closed && closedAt && <span className="text-gray-500">（{new Date(closedAt).toLocaleString()} 關閉・管理員仍可代加）</span>}
            </span>
            <button
                onClick={toggle}
                disabled={busy}
                className={`shrink-0 px-3 py-1.5 rounded-lg font-bold disabled:opacity-40 ${
                    closed ? 'bg-orange-600 text-white' : 'bg-slate-700 text-white'
                }`}
            >
                {busy ? '處理中...' : closed ? '重新開放' : '關閉群內加購'}
            </button>
        </div>
    )
}
