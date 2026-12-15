'use client'

import { useState } from 'react'
import { ask, notify } from '@/app/_components/dialog'
import { COMMON_RARITIES } from '@/lib/box/rarity'
import type { RarityRenamePlan } from '@/lib/box/rarity-rename'

// 卡片管理的「批次改稀有度名稱」（例：整盒的 SE 改成 SER），規則見 lib/box/rarity-rename
// 1. 選原本的稀有度、填新名稱 → 先向伺服器預覽（不寫入）
// 2. 確認視窗列出：要改名的張數、其中已有人訂的卡（照改，訂單跟著顯示新名稱）、
//    已經有新名稱而要刪除的重複稀有度（以及會一起刪掉的定價、露天照片等設定）、不能合併而略過的卡
// 3. 確認後才寫入；只刪除確認視窗列出的重複稀有度

const LIST_MAX = 10
const listText = (items: string[]) => items.slice(0, LIST_MAX).join('\n') + (items.length > LIST_MAX ? `\n…等 ${items.length} 張` : '')

export default function RarityRename({
    code,
    rarities,
    disabled,
    onDone,
}: {
    code: string
    rarities: { rarity: string; count: number }[] // 這一盒現有的稀有度與張數
    disabled: boolean
    onDone: () => Promise<void>
}) {
    const [open, setOpen] = useState(false)
    const [from, setFrom] = useState('')
    const [to, setTo] = useState('')
    const [busy, setBusy] = useState(false)

    const post = async (body: object) => {
        const res = await fetch(`/api/admin/boxes/${encodeURIComponent(code)}/rarity-rename`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
        })
        return res.json()
    }

    const run = async () => {
        const target = to.trim()
        if (!from || !target) return
        setBusy(true)
        try {
            const preview = await post({ from, to: target })
            if (!preview.success) return void (await notify(preview.error, { title: '無法修改' }))
            const plan: RarityRenamePlan = preview.plan
            if (plan.rename.length + plan.merge.length === 0) {
                return void (await notify(
                    plan.blocked.length > 0
                        ? `沒有可以修改的卡：這 ${plan.blocked.length} 張已經有「${target}」，而且「${from}」已經有人訂，不能合併，請手動處理。\n\n${listText(plan.blocked.map((b) => b.cardNumber))}`
                        : `這一盒沒有「${from}」。`,
                    { title: '無法修改' }
                ))
            }

            const ordered = plan.rename.filter((r) => r.tickets > 0)
            // 純合併（沒有要改名的卡）時不要出現「把 0 張卡…改成…」
            const parts = [
                plan.rename.length > 0
                    ? `把 ${plan.rename.length} 張卡的「${from}」改成「${target}」？`
                    : `「${from}」要合併到「${target}」？`,
            ]
            if (ordered.length > 0) {
                parts.push(
                    `其中 ${ordered.length} 張已經有人訂（共 ${ordered.reduce((n, r) => n + r.tickets, 0)} 筆），照樣修改，訂單會改顯示「${target}」：\n` +
                        listText(ordered.map((r) => `${r.cardNumber}（${r.tickets} 筆）`))
                )
            }
            if (plan.merge.length > 0) {
                parts.push(
                    `⚠️ 這 ${plan.merge.length} 張已經有「${target}」，會「刪除」重複的「${from}」（沒有人訂）：\n` +
                        listText(plan.merge.map((m) => `${m.cardNumber}${m.loses.length > 0 ? `（會一起刪掉：${m.loses.join('、')}）` : ''}`))
                )
            }
            if (plan.blocked.length > 0) {
                parts.push(
                    `這 ${plan.blocked.length} 張已經有「${target}」，但「${from}」已經有人訂，不能合併，會略過（請手動處理）：\n` +
                        listText(plan.blocked.map((b) => `${b.cardNumber}（${b.tickets} 筆）`))
                )
            }
            if (!(await ask(parts.join('\n\n'), { title: '批次改稀有度名稱', confirmText: '修改', danger: plan.merge.length > 0 }))) return

            const done = await post({ from, to: target, confirm: true, mergeSkuIds: plan.merge.map((m) => m.skuId) })
            await notify(done.success ? done.message : done.error, done.success ? { title: '批次改稀有度名稱' } : { title: '修改失敗' })
            if (done.success) {
                setFrom('')
                setTo('')
                await onDone()
            }
        } catch (e) {
            console.error(e)
            await notify('請求失敗，請確認網路狀態', { title: '修改失敗' })
        } finally {
            setBusy(false)
        }
    }

    if (!open) {
        return (
            <button
                onClick={() => setOpen(true)}
                disabled={disabled || rarities.length === 0}
                className="text-xs px-2.5 py-1 rounded-lg border border-slate-300 text-slate-700 bg-white hover:bg-slate-50 disabled:opacity-40"
            >
                🏷️ 批次改稀有度名稱
            </button>
        )
    }

    return (
        <div className="border border-slate-200 bg-slate-50 rounded-lg p-2 space-y-1.5 text-xs">
            <div className="flex flex-wrap items-center gap-1.5">
                <span className="font-bold text-slate-700">批次改稀有度名稱：</span>
                <select
                    value={from}
                    onChange={(e) => setFrom(e.target.value)}
                    disabled={busy}
                    aria-label="原本的稀有度"
                    className="border rounded px-1.5 py-1 bg-white"
                >
                    <option value="">選擇原本的稀有度</option>
                    {rarities.map((r) => (
                        <option key={r.rarity} value={r.rarity}>
                            {r.rarity}（{r.count} 張）
                        </option>
                    ))}
                </select>
                <span>改成</span>
                <input
                    value={to}
                    onChange={(e) => setTo(e.target.value)}
                    disabled={busy}
                    list="rarity-rename-options"
                    placeholder="新名稱，例 SER"
                    aria-label="新的稀有度名稱"
                    className="w-36 sm:w-40 border rounded px-1.5 py-1 bg-white"
                />
                <datalist id="rarity-rename-options">
                    {COMMON_RARITIES.map((r) => (
                        <option key={r} value={r} />
                    ))}
                </datalist>
                <button
                    onClick={run}
                    disabled={busy || disabled || !from || !to.trim() || to.trim() === from}
                    className="bg-slate-800 text-white px-2.5 py-1 rounded font-bold disabled:opacity-40"
                >
                    {busy ? '處理中…' : '預覽並修改'}
                </button>
                <button onClick={() => setOpen(false)} disabled={busy} className="underline text-gray-500">
                    收起
                </button>
            </div>
            <p className="text-[10px] text-gray-500">
                整盒一起改，按下後會先列出影響的卡再讓你確認。已有人訂的照改（訂單跟著改名）；同一張卡已經有新名稱時，沒人訂的舊稀有度會刪除、有人訂的略過。
            </p>
        </div>
    )
}
