'use client'

import { useState } from 'react'
import RarityPicker from './rarity-picker'

// 卡盒設定頁的卡片管理：展開才載入卡片清單
// - 新增一張卡、編輯卡號 / 卡名 / 卡圖 / 稀有度、刪除卡
// - 有人訂過（含已取消）的稀有度不能移除、卡不能刪除，伺服器也會再檢查

type Sku = { id: number; rarity: string; ticketCount: number }
type Card = { id: number; cardNumber: string; name: string; imageUrl: string | null; skus: Sku[] }
type Form = { cardNumber: string; name: string; imageUrl: string; rarities: string[] }

const emptyForm: Form = { cardNumber: '', name: '', imageUrl: '', rarities: [] }


async function loadCards(code: string): Promise<Card[] | null> {
    try {
        const res = await fetch(`/api/admin/boxes/${encodeURIComponent(code)}/cards`)
        const data = await res.json()
        return data.success ? data.cards : null
    } catch (e) {
        console.error(e)
        return null
    }
}

export default function CardManager({ code, onChanged }: { code: string; onChanged: () => void }) {
    const [open, setOpen] = useState(false)
    const [cards, setCards] = useState<Card[] | null | undefined>(undefined) // undefined = 還沒載入
    const [keyword, setKeyword] = useState('')
    const [adding, setAdding] = useState<Form | null>(null)
    const [editing, setEditing] = useState<{ id: number; form: Form } | null>(null)
    const [busy, setBusy] = useState(false)

    const reload = async () => {
        setCards(await loadCards(code))
        onChanged()
    }

    const toggle = async () => {
        const next = !open
        setOpen(next)
        if (next && cards === undefined) setCards(await loadCards(code))
    }

    const send = async (url: string, method: string, body?: object) => {
        setBusy(true)
        try {
            const res = await fetch(url, {
                method,
                headers: { 'Content-Type': 'application/json' },
                body: body ? JSON.stringify(body) : undefined,
            })
            const data = await res.json()
            if (!data.success) {
                alert('操作失敗: ' + data.error)
                return false
            }
            await reload()
            return true
        } catch (e) {
            console.error(e)
            alert('請求失敗，請確認伺服器狀態')
            return false
        } finally {
            setBusy(false)
        }
    }

    const toBody = (f: Form) => ({
        cardNumber: f.cardNumber,
        name: f.name,
        imageUrl: f.imageUrl,
        rarities: f.rarities,
    })

    const handleAdd = async () => {
        if (!adding) return
        if (await send(`/api/admin/boxes/${encodeURIComponent(code)}/cards`, 'POST', toBody(adding))) setAdding(null)
    }

    const handleSave = async () => {
        if (!editing) return
        if (await send(`/api/admin/cards/${editing.id}`, 'PATCH', toBody(editing.form))) setEditing(null)
    }

    const handleDelete = async (c: Card) => {
        if (!confirm(`確定刪除 ${c.cardNumber} ${c.name}？`)) return
        await send(`/api/admin/cards/${c.id}`, 'DELETE')
    }

    const kw = keyword.trim().toLowerCase()
    const list = (cards ?? []).filter(
        (c) => !kw || c.cardNumber.toLowerCase().includes(kw) || c.name.toLowerCase().includes(kw)
    )
    const field = 'w-full text-sm border rounded-lg px-2 py-1 bg-gray-50'
    const boxRarities = [...new Set((cards ?? []).flatMap((c) => c.skus.map((s) => s.rarity)))]

    const formFields = (f: Form, set: (f: Form) => void, lockedRarities: string[] = []) => (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs text-gray-600">
            <label className="space-y-0.5">
                <span>卡號 *</span>
                <input value={f.cardNumber} onChange={(e) => set({ ...f, cardNumber: e.target.value })} className={field} />
            </label>
            <label className="space-y-0.5">
                <span>卡名 *</span>
                <input value={f.name} onChange={(e) => set({ ...f, name: e.target.value })} className={field} />
            </label>
            <label className="space-y-0.5">
                <span>卡圖網址</span>
                <input
                    value={f.imageUrl}
                    onChange={(e) => set({ ...f, imageUrl: e.target.value })}
                    placeholder="https://..."
                    className={field}
                />
            </label>
            <div className="space-y-0.5 sm:col-span-2">
                <span>稀有度</span>
                <RarityPicker
                    value={f.rarities}
                    onChange={(rarities) => set({ ...f, rarities })}
                    boxRarities={boxRarities}
                    locked={lockedRarities}
                />
            </div>
            {lockedRarities.length > 0 && (
                <p className="sm:col-span-2 text-[10px] text-amber-700">
                    標 ★ 的 {lockedRarities.join('、')} 已經有人訂過，不能移除。
                </p>
            )}
        </div>
    )

    return (
        <section className="bg-white rounded-xl shadow-sm border border-slate-200">
            <button onClick={toggle} aria-expanded={open} className="w-full flex justify-between px-5 py-4 text-sm font-bold text-slate-700">
                <span>🃏 卡片管理（新增 / 編輯 / 刪除單張卡）</span>
                <span className="text-xs text-gray-400 font-normal">{open ? '收合 ▲' : '展開 ▼'}</span>
            </button>
            {open && (
                <div className="border-t px-5 py-4 space-y-3">
                    {cards === undefined ? (
                        <p className="text-xs text-gray-400">載入卡片中...</p>
                    ) : cards === null ? (
                        <p className="text-xs text-red-500">卡片載入失敗，請重新整理。</p>
                    ) : (
                        <>
                            <div className="flex gap-2">
                                <input
                                    value={keyword}
                                    onChange={(e) => setKeyword(e.target.value)}
                                    placeholder="搜尋卡號 / 卡名"
                                    aria-label="搜尋卡號或卡名"
                                    className="flex-1 min-w-0 text-sm border rounded-lg px-3 py-1.5"
                                />
                                {!adding && (
                                    <button
                                        onClick={() => setAdding(emptyForm)}
                                        className="shrink-0 text-xs bg-slate-800 text-white px-3 rounded-lg font-bold"
                                    >
                                        ＋ 新增卡片
                                    </button>
                                )}
                            </div>

                            {adding && (
                                <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-2">
                                    <div className="text-xs font-bold text-slate-700">新增卡片</div>
                                    {formFields(adding, setAdding)}
                                    <div className="flex justify-end gap-2 text-xs">
                                        <button onClick={() => setAdding(null)} disabled={busy} className="underline text-gray-500">
                                            取消
                                        </button>
                                        <button
                                            onClick={handleAdd}
                                            disabled={busy || !adding.cardNumber.trim() || !adding.name.trim() || adding.rarities.length === 0}
                                            className="bg-slate-800 text-white px-3 py-1 rounded font-bold disabled:opacity-40"
                                        >
                                            新增
                                        </button>
                                    </div>
                                </div>
                            )}

                            <p className="text-[10px] text-gray-400">
                                共 {cards.length} 張卡{kw && `，符合 ${list.length} 張`}。有人訂過的稀有度以 ★ 標示，不能移除；有訂購紀錄的卡不能刪除。
                            </p>
                            <div className="divide-y divide-gray-100 border-y border-gray-100 text-xs">
                                {list.map((c) => {
                                    const used = c.skus.some((s) => s.ticketCount > 0)
                                    const isEditing = editing?.id === c.id
                                    return (
                                        <div key={c.id} className="py-2 space-y-2">
                                            <div className="flex items-center gap-2">
                                                <span className="text-gray-400 w-24 shrink-0 truncate">{c.cardNumber}</span>
                                                <span className="flex-1 min-w-0 truncate font-bold">
                                                    {c.name}
                                                    {!c.imageUrl && <span className="ml-1 font-normal text-[10px] text-gray-400">無圖</span>}
                                                </span>
                                                <span className="flex flex-wrap gap-0.5 shrink-0 max-w-[40%] justify-end">
                                                    {c.skus.map((s) => (
                                                        <span
                                                            key={s.id}
                                                            className={`px-1 rounded ${s.ticketCount > 0 ? 'bg-blue-50 text-blue-700' : 'bg-slate-100 text-slate-600'}`}
                                                            title={s.ticketCount > 0 ? `已有 ${s.ticketCount} 張訂購紀錄` : undefined}
                                                        >
                                                            {s.rarity}
                                                            {s.ticketCount > 0 && '★'}
                                                        </span>
                                                    ))}
                                                </span>
                                                {!isEditing && (
                                                    <span className="flex gap-2 shrink-0">
                                                        <button
                                                            onClick={() =>
                                                                setEditing({
                                                                    id: c.id,
                                                                    form: {
                                                                        cardNumber: c.cardNumber,
                                                                        name: c.name,
                                                                        imageUrl: c.imageUrl ?? '',
                                                                        rarities: c.skus.map((s) => s.rarity),
                                                                    },
                                                                })
                                                            }
                                                            disabled={busy}
                                                            className="underline text-slate-600"
                                                        >
                                                            編輯
                                                        </button>
                                                        <button
                                                            onClick={() => handleDelete(c)}
                                                            disabled={busy || used}
                                                            title={used ? '已有訂購紀錄，不能刪除' : undefined}
                                                            className="underline text-red-600 disabled:text-gray-300 disabled:no-underline"
                                                        >
                                                            刪除
                                                        </button>
                                                    </span>
                                                )}
                                            </div>
                                            {isEditing && editing && (
                                                <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-2">
                                                    {formFields(
                                                        editing.form,
                                                        (form) => setEditing({ id: c.id, form }),
                                                        c.skus.filter((s) => s.ticketCount > 0).map((s) => s.rarity)
                                                    )}
                                                    <div className="flex justify-end gap-2">
                                                        <button onClick={() => setEditing(null)} disabled={busy} className="underline text-gray-500">
                                                            取消
                                                        </button>
                                                        <button
                                                            onClick={handleSave}
                                                            disabled={busy || !editing.form.cardNumber.trim() || !editing.form.name.trim() || editing.form.rarities.length === 0}
                                                            className="bg-slate-800 text-white px-3 py-1 rounded font-bold disabled:opacity-40"
                                                        >
                                                            儲存
                                                        </button>
                                                    </div>
                                                </div>
                                            )}
                                        </div>
                                    )
                                })}
                            </div>
                        </>
                    )}
                </div>
            )}
        </section>
    )
}
