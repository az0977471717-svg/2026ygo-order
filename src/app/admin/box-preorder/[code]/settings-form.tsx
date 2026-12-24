'use client'

import { useState } from 'react'
import { parseBoxSaleInput, percentToPrice, type Tier } from '@/lib/box-preorder/box-preorder-rules'

// 開整盒預購、修改設定的表單（後台管理頁用；只有管理員看得到）
// 階梯可以直接填每盒價，或填「降 X%」換算成整數（四捨五入到元）
// 成本價只有管理員看得到；店裡有成本價會員但沒填成本價時，提醒他們會照團購價

export type SettingsValue = { basePrice: number; tiers: Tier[]; openAt: string | null; closeAt: string | null; maxPerUser: number | null; costPrice: number | null }

const pad = (n: number) => String(n).padStart(2, '0')
// ISO → datetime-local 的值（本地時間）
export function toLocalInput(iso: string | null) {
    if (!iso) return ''
    const d = new Date(iso)
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

type Row = { minBoxes: string; unitPrice: string; percent: string }

export default function SettingsForm({
    initial,
    isNew,
    hasCostMembers,
    busy,
    onSubmit,
    onCancel,
}: {
    initial: SettingsValue | null
    isNew: boolean
    hasCostMembers: boolean
    busy: boolean
    onSubmit: (body: object, publish: boolean) => void
    onCancel?: () => void
}) {
    const [base, setBase] = useState(initial ? String(initial.basePrice) : '')
    const [rows, setRows] = useState<Row[]>(initial?.tiers.map((t) => ({ minBoxes: String(t.minBoxes), unitPrice: String(t.unitPrice), percent: '' })) ?? [])
    const [openAt, setOpenAt] = useState(toLocalInput(initial?.openAt ?? new Date().toISOString()))
    const [closeAt, setCloseAt] = useState(toLocalInput(initial?.closeAt ?? null))
    const [max, setMax] = useState(initial?.maxPerUser ? String(initial.maxPerUser) : '')
    const [cost, setCost] = useState(initial?.costPrice != null ? String(initial.costPrice) : '')

    const baseNum = Number(base)
    const setRow = (i: number, patch: Partial<Row>) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)))
    const applyPercent = (i: number, text: string) => {
        const pct = Number(text)
        setRow(i, { percent: text, ...(text && Number.isFinite(pct) && pct > 0 && pct < 100 && baseNum > 0 ? { unitPrice: String(percentToPrice(baseNum, pct)) } : {}) })
    }
    const num = (s: string) => (s.trim() === '' ? null : Number(s))
    const body = {
        basePrice: num(base),
        tiers: rows.filter((r) => r.minBoxes.trim() || r.unitPrice.trim()).map((r) => ({ minBoxes: num(r.minBoxes), unitPrice: num(r.unitPrice) })),
        openAt: openAt ? new Date(openAt).toISOString() : '',
        closeAt: closeAt ? new Date(closeAt).toISOString() : '',
        maxPerUser: num(max),
        costPrice: num(cost),
    }
    const check = parseBoxSaleInput(body, new Date())
    const problem = check.ok ? null : check.error
    const input = 'w-full text-sm border rounded-lg px-2 py-2 bg-gray-50'

    return (
        <div className="bg-white rounded-xl p-4 shadow-sm space-y-4 text-xs text-gray-600">
            <label className="block space-y-1">
                <span className="font-bold text-gray-800">基準每盒價（1 盒起）</span>
                <input inputMode="numeric" value={base} onChange={(e) => setBase(e.target.value.replace(/\D/g, ''))} className={input} placeholder="例：2500" />
            </label>

            <div className="space-y-2">
                <p className="font-bold text-gray-800">湊盒階梯（選填）：全團喊滿幾盒，每盒降到多少</p>
                {rows.map((r, i) => (
                    <div key={i} className="flex flex-wrap items-center gap-1.5">
                        <span>滿</span>
                        <input inputMode="numeric" value={r.minBoxes} onChange={(e) => setRow(i, { minBoxes: e.target.value.replace(/\D/g, '') })} className="w-16 text-sm border rounded-lg px-2 py-1.5 bg-gray-50" />
                        <span>盒 → 每盒 $</span>
                        <input inputMode="numeric" value={r.unitPrice} onChange={(e) => setRow(i, { unitPrice: e.target.value.replace(/\D/g, ''), percent: '' })} className="w-24 text-sm border rounded-lg px-2 py-1.5 bg-gray-50" />
                        <span className="text-gray-400">或 降</span>
                        <input inputMode="decimal" value={r.percent} onChange={(e) => applyPercent(i, e.target.value.replace(/[^\d.]/g, ''))} className="w-14 text-sm border rounded-lg px-2 py-1.5 bg-gray-50" />
                        <span className="text-gray-400">%</span>
                        <button onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))} className="ml-auto text-gray-400 hover:text-red-600 px-2 py-1" aria-label="刪除這一階">
                            ✕
                        </button>
                    </div>
                ))}
                {rows.length < 10 && (
                    <button onClick={() => setRows((rs) => [...rs, { minBoxes: '', unitPrice: '', percent: '' }])} className="text-xs font-bold border rounded-lg px-3 py-1.5 hover:bg-slate-50">
                        ＋ 加一階
                    </button>
                )}
                {!isNew && <p className="text-gray-400">開放喊單後價格只能調降（任何盒數下都不能比原本貴）。</p>}
            </div>

            <div className="grid sm:grid-cols-2 gap-3">
                <label className="space-y-1">
                    <span className="font-bold text-gray-800">開放喊單</span>
                    <input type="datetime-local" value={openAt} onChange={(e) => setOpenAt(e.target.value)} className={input} />
                </label>
                <label className="space-y-1">
                    <span className="font-bold text-gray-800">叫貨（截單）</span>
                    <input type="datetime-local" value={closeAt} onChange={(e) => setCloseAt(e.target.value)} className={input} />
                </label>
                <label className="space-y-1">
                    <span className="font-bold text-gray-800">每人最多喊幾盒（選填）</span>
                    <input inputMode="numeric" value={max} onChange={(e) => setMax(e.target.value.replace(/\D/g, ''))} className={input} placeholder="不限" />
                </label>
                <label className="space-y-1">
                    <span className="font-bold text-gray-800">🔒 成本價（只有管理員看得到，選填）</span>
                    <input inputMode="numeric" value={cost} onChange={(e) => setCost(e.target.value.replace(/\D/g, ''))} className={input} placeholder="例：2000" />
                </label>
            </div>
            {hasCostMembers && cost.trim() === '' && <p className="text-amber-700">ℹ 店裡有設定「成本價」的會員；這次沒填成本價，他們會照團購價。</p>}
            {problem && (base || closeAt) && <p className="text-amber-700">{problem}</p>}

            <div className="flex flex-wrap gap-2">
                {isNew ? (
                    <>
                        <button
                            disabled={!!problem || busy}
                            onClick={() => onSubmit(body, false)}
                            className="flex-1 border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 rounded-xl py-2.5 font-bold text-sm disabled:opacity-40"
                        >
                            先存為準備中
                        </button>
                        <button
                            disabled={!!problem || busy}
                            onClick={() => onSubmit(body, true)}
                            className="flex-1 bg-sky-600 hover:bg-sky-700 text-white rounded-xl py-2.5 font-bold text-sm disabled:opacity-40"
                        >
                            🚀 建立並開放給群友
                        </button>
                    </>
                ) : (
                    <>
                        {onCancel && (
                            <button onClick={onCancel} className="flex-1 border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 rounded-xl py-2.5 font-bold text-sm">
                                取消
                            </button>
                        )}
                        <button
                            disabled={!!problem || busy}
                            onClick={() => onSubmit(body, false)}
                            className="flex-1 bg-slate-800 hover:bg-slate-900 text-white rounded-xl py-2.5 font-bold text-sm disabled:opacity-40"
                        >
                            💾 儲存設定
                        </button>
                    </>
                )}
            </div>
        </div>
    )
}
