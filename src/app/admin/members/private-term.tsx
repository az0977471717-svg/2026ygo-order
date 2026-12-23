'use client'

import { useState } from 'react'
import { notify } from '@/app/_components/dialog'

// 會員頁的「🔒 整盒專屬價」（只有管理員看得到這一區；PUT /api/admin/users/[id]/private-terms）
// 成本價：整盒預購有填成本價就用成本價；每盒折 $N；少 N%。跟團購價取較低；店長個別覆寫的單價優先

export type PrivateTerm = { discountType: string; discountVal: number | null; note: string | null } | null

const label = (t: NonNullable<PrivateTerm>) =>
    t.discountType === 'COST' ? '成本價' : t.discountType === 'MINUS' ? `每盒折 $${(t.discountVal ?? 0).toLocaleString()}` : `少 ${t.discountVal ?? 0}%`

export default function PrivateTermEditor({ userId, name, term, onSaved }: { userId: string; name: string; term: PrivateTerm; onSaved: () => void }) {
    const [open, setOpen] = useState(false)
    const [type, setType] = useState<string>(term?.discountType ?? 'NONE')
    const [val, setVal] = useState(term?.discountVal != null ? String(term.discountVal) : '')
    const [note, setNote] = useState(term?.note ?? '')
    const [busy, setBusy] = useState(false)

    const save = async () => {
        setBusy(true)
        try {
            const body = { term: type === 'NONE' ? null : { discountType: type, discountVal: type === 'COST' ? null : Number(val) }, note }
            const d = await (await fetch(`/api/admin/users/${encodeURIComponent(userId)}/private-terms`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).json()
            void notify(d.success ? d.message : d.error, { title: d.success ? `${name} 的整盒專屬價` : '儲存失敗' })
            if (d.success) {
                setOpen(false)
                onSaved()
            }
        } catch (e) {
            console.error(e)
            void notify('沒收到伺服器回應，請重新整理確認結果', { title: '儲存失敗' })
        } finally {
            setBusy(false)
        }
    }

    if (!open) {
        return (
            <button onClick={() => setOpen(true)} className="text-[11px] text-slate-500 border border-dashed border-slate-300 px-2 py-0.5 rounded">
                🔒 整盒專屬價：{term ? `${label(term)}${term.note ? `（${term.note}）` : ''}` : '無'}
            </button>
        )
    }
    const choice = (v: string, text: string) => (
        <label className="flex items-center gap-1">
            <input type="radio" name={`term-${userId}`} checked={type === v} onChange={() => setType(v)} />
            {text}
        </label>
    )
    return (
        <div className="border border-dashed border-slate-300 rounded-lg p-2 space-y-2 text-xs">
            <p className="font-bold text-slate-600">🔒 整盒專屬價（只有管理員看得到；跟團購價取較低）</p>
            <div className="flex flex-wrap gap-3">
                {choice('NONE', '無')}
                {choice('COST', '成本價')}
                {choice('MINUS', '每盒折 $')}
                {choice('PERCENT', '少 %')}
            </div>
            {(type === 'MINUS' || type === 'PERCENT') && (
                <input inputMode="numeric" value={val} onChange={(e) => setVal(e.target.value.replace(/\D/g, ''))} placeholder={type === 'MINUS' ? '每盒折幾元' : '少幾 %（10 = 打九折）'} className="w-full border rounded px-2 py-1 bg-gray-50" />
            )}
            <input value={note} maxLength={50} onChange={(e) => setNote(e.target.value)} placeholder="備註（例：元老）" className="w-full border rounded px-2 py-1 bg-gray-50" />
            <div className="flex gap-2">
                <button onClick={() => setOpen(false)} className="flex-1 border rounded py-1.5 font-bold">
                    取消
                </button>
                <button disabled={busy} onClick={() => void save()} className="flex-1 bg-slate-800 text-white rounded py-1.5 font-bold disabled:opacity-40">
                    儲存
                </button>
            </div>
        </div>
    )
}
