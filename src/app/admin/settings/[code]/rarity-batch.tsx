'use client'

import { useState } from 'react'
import { ask, notify } from '@/app/_components/dialog'
import { COMMON_RARITIES, sortRarities } from '@/lib/box/rarity'
import type { RarityDeletePlan, RarityRenamePlan } from '@/lib/box/rarity-rename'

// 卡片管理「已選的卡」的批次處理稀有度：把某個稀有度改名，或刪除這個稀有度（規則見 lib/box/rarity-rename）
// 只處理勾選的卡：錯的稀有度常只出現在部分卡，同一個稀有度在別張卡可能是對的；整盒都要改就篩選後全選
// 1. 選稀有度（只列已選的卡上有的）→ 填新名稱按「改成」，或按「刪除這個稀有度」
// 2. 先向伺服器預覽（不寫入），確認視窗列出影響的卡、會一起刪掉的設定、略過的卡
// 3. 確認後才寫入；只做確認視窗列出的

const LIST_MAX = 10
const listText = (items: string[]) => items.slice(0, LIST_MAX).join('\n') + (items.length > LIST_MAX ? `\n…等 ${items.length} 張` : '')
const losesText = (loses: string[]) => (loses.length > 0 ? `（會一起刪掉：${loses.join('、')}）` : '')
// 略過的卡為什麼不能動：有人訂（幾筆）、撥給過露天（在露天或露天已賣）
const blockedText = (b: { cardNumber: string; tickets: number; ruten?: boolean }) =>
    `${b.cardNumber}（${[b.tickets > 0 && `${b.tickets} 筆`, b.ruten && '撥給過露天'].filter(Boolean).join('・')}）`

export default function RarityBatch({
    code,
    cards,
    disabled,
    onDone,
}: {
    code: string
    cards: { id: number; skus: { rarity: string }[] }[] // 已選的卡
    disabled: boolean
    onDone: () => Promise<void>
}) {
    const [picked, setPicked] = useState('')
    const [to, setTo] = useState('')
    const [busy, setBusy] = useState(false)

    const rarities = sortRarities(
        [...new Set(cards.flatMap((c) => c.skus.map((s) => s.rarity)))].map((rarity) => ({
            rarity,
            count: cards.filter((c) => c.skus.some((s) => s.rarity === rarity)).length,
        })),
        (r) => r.rarity
    )
    // 選過的稀有度在改了勾選後不在已選的卡上時，視同沒選
    const from = rarities.some((r) => r.rarity === picked) ? picked : ''
    const cardIds = cards.map((c) => c.id)

    const post = async (path: string, body: object) => {
        const res = await fetch(`/api/admin/boxes/${encodeURIComponent(code)}/${path}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ...body, cardIds }),
        })
        return res.json()
    }

    const guard = async (title: string, fn: () => Promise<void>) => {
        setBusy(true)
        try {
            await fn()
        } catch (e) {
            console.error(e)
            await notify('請求失敗，請確認網路狀態', { title })
        } finally {
            setBusy(false)
        }
    }

    const rename = () =>
        guard('修改失敗', async () => {
            const target = to.trim()
            if (!from || !target) return
            const preview = await post('rarity-rename', { from, to: target })
            if (!preview.success) return void (await notify(preview.error, { title: '無法修改' }))
            const plan: RarityRenamePlan = preview.plan
            if (plan.rename.length + plan.merge.length === 0) {
                return void (await notify(
                    plan.blocked.length > 0
                        ? `沒有可以修改的卡：這 ${plan.blocked.length} 張已經有「${target}」，而且「${from}」已經有人訂或撥給過露天，不能合併，請手動處理。\n\n${listText(plan.blocked.map(blockedText))}`
                        : `已選的卡沒有「${from}」。`,
                    { title: '無法修改' }
                ))
            }

            const ordered = plan.rename.filter((r) => r.tickets > 0)
            // 純合併（沒有要改名的卡）時不要出現「把 0 張卡…改成…」
            const parts = [
                plan.rename.length > 0
                    ? `把 ${plan.rename.length} 張卡的「${from}」改成「${target}」？\n${listText(plan.rename.map((r) => r.cardNumber))}`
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
                        listText(plan.merge.map((m) => `${m.cardNumber}${losesText(m.loses)}`))
                )
            }
            if (plan.blocked.length > 0) {
                parts.push(
                    `這 ${plan.blocked.length} 張已經有「${target}」，但「${from}」已經有人訂或撥給過露天，不能合併，會略過（請手動處理）：\n` +
                        listText(plan.blocked.map(blockedText))
                )
            }
            if (!(await ask(parts.join('\n\n'), { title: '批次改稀有度', confirmText: '修改', danger: plan.merge.length > 0 }))) return

            const done = await post('rarity-rename', { from, to: target, confirm: true, mergeSkuIds: plan.merge.map((m) => m.skuId) })
            await notify(done.success ? done.message : done.error, done.success ? { title: '批次改稀有度' } : { title: '修改失敗' })
            if (done.success) {
                setPicked('')
                setTo('')
                await onDone()
            }
        })

    const remove = () =>
        guard('刪除失敗', async () => {
            if (!from) return
            const preview = await post('rarity-delete', { rarity: from })
            if (!preview.success) return void (await notify(preview.error, { title: '無法刪除' }))
            const plan: RarityDeletePlan = preview.plan
            if (plan.removeSku.length + plan.deleteCard.length === 0) {
                return void (await notify(
                    plan.blocked.length > 0
                        ? `沒有可以刪除的：這 ${plan.blocked.length} 張的「${from}」已經有人訂過（保留號碼牌紀錄）或撥給過露天（露天・庫存要先撥回、已賣出的保留紀錄）。\n\n${listText(plan.blocked.map(blockedText))}`
                        : `已選的卡沒有「${from}」。`,
                    { title: '無法刪除' }
                ))
            }

            const parts = [`刪除已選的卡上的「${from}」？`]
            if (plan.removeSku.length > 0) {
                parts.push(`・刪除 ${plan.removeSku.length} 張卡的「${from}」：\n` + listText(plan.removeSku.map((r) => `${r.cardNumber}${losesText(r.loses)}`)))
            }
            if (plan.deleteCard.length > 0) {
                parts.push(
                    `・⚠️ 這 ${plan.deleteCard.length} 張只有「${from}」這一種，會「整張卡刪除」（卡圖一起刪）：\n` +
                        listText(plan.deleteCard.map((d) => `${d.cardNumber}${losesText(d.loses)}`))
                )
            }
            if (plan.blocked.length > 0) {
                parts.push(
                    `・略過 ${plan.blocked.length} 張：「${from}」已經有人訂過（保留號碼牌紀錄）或撥給過露天：\n` +
                        listText(plan.blocked.map(blockedText))
                )
            }
            if (!(await ask(parts.join('\n\n'), { title: '批次刪除稀有度', confirmText: '刪除', danger: true }))) return

            const done = await post('rarity-delete', {
                rarity: from,
                confirm: true,
                skuIds: plan.removeSku.map((r) => r.skuId),
                deleteCardIds: plan.deleteCard.map((d) => d.cardId),
            })
            await notify(done.success ? done.message : done.error, done.success ? { title: '批次刪除稀有度' } : { title: '刪除失敗' })
            if (done.success) {
                setPicked('')
                await onDone()
            }
        })

    const off = busy || disabled
    return (
        <div className="w-full flex flex-wrap items-center gap-1.5 border border-slate-200 bg-slate-50 rounded-lg p-2">
            <span className="font-bold text-slate-700">已選的卡的稀有度：</span>
            <select
                value={from}
                onChange={(e) => setPicked(e.target.value)}
                disabled={off}
                aria-label="要處理的稀有度"
                className="border rounded px-1.5 py-1 bg-white"
            >
                <option value="">選擇稀有度</option>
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
                disabled={off}
                list="rarity-batch-options"
                placeholder="新名稱，例 UR"
                aria-label="新的稀有度名稱"
                className="w-28 sm:w-36 border rounded px-1.5 py-1 bg-white"
            />
            <datalist id="rarity-batch-options">
                {COMMON_RARITIES.map((r) => (
                    <option key={r} value={r} />
                ))}
            </datalist>
            <button
                onClick={rename}
                disabled={off || !from || !to.trim() || to.trim() === from}
                className="bg-slate-800 text-white px-2.5 py-1 rounded font-bold disabled:opacity-40"
            >
                {busy ? '處理中…' : '改名'}
            </button>
            <span className="text-gray-400">或</span>
            <button
                onClick={remove}
                disabled={off || !from}
                className="border border-red-300 text-red-700 bg-white px-2.5 py-1 rounded font-bold disabled:opacity-40"
            >
                🗑 刪除這個稀有度
            </button>
        </div>
    )
}
