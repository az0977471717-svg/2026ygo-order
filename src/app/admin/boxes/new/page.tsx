'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import AdminHeader from '@/app/admin/_components/admin-header'
import AdminOnly from '@/app/admin/_components/admin-only'

// 新增卡盒：建立後是「準備中」（玩家看不到），直接進入卡盒設定頁匯入卡片，準備好再按「公開給玩家」

const CODE_RE = /^[A-Za-z0-9_-]{1,32}$/

// 只有管理員能新增卡盒：助手打開時顯示說明
export default function NewBoxPage() {
    return (
        <AdminOnly title="＋ 新增卡盒">
            <NewBoxForm />
        </AdminOnly>
    )
}

function NewBoxForm() {
    const router = useRouter()
    const [code, setCode] = useState('')
    const [name, setName] = useState('')
    const [releaseDate, setReleaseDate] = useState('')
    const [openAt, setOpenAt] = useState('')
    const [closeAt, setCloseAt] = useState('')
    const [saving, setSaving] = useState(false)

    const error = !code
        ? ''
        : !CODE_RE.test(code)
          ? '卡盒代號限英數字、- 與 _，最多 32 字'
          : openAt && closeAt && new Date(openAt) >= new Date(closeAt)
            ? '截止時間必須晚於開放時間'
            : ''
    const ready = code && name.trim() && releaseDate && openAt && closeAt && !error

    const handleCreate = async () => {
        if (!ready) return
        setSaving(true)
        try {
            // datetime-local 是瀏覽器本地時間，轉成含時區的 ISO 字串再送出
            const res = await fetch('/api/admin/boxes', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    code: code.trim(),
                    name: name.trim(),
                    releaseDate: new Date(`${releaseDate}T00:00`).toISOString(),
                    openAt: new Date(openAt).toISOString(),
                    closeAt: new Date(closeAt).toISOString(),
                }),
            })
            const data = await res.json()
            if (!data.success) {
                alert('新增失敗: ' + data.error)
                return
            }
            router.push(`/admin/settings/${encodeURIComponent(data.box.code)}`)
        } catch (e) {
            console.error(e)
            alert('新增請求失敗，請確認伺服器狀態')
        } finally {
            setSaving(false)
        }
    }

    const field = 'w-full text-sm border rounded-lg px-2 py-1.5 bg-gray-50'

    return (
        <main className="min-h-screen bg-gray-100 pb-12 text-gray-800">
            <AdminHeader title="＋ 新增卡盒" subtitle="建立後到卡盒設定匯入或新增卡片" backHref="/admin" />

            <div className="max-w-2xl mx-auto p-4">
                <section className="bg-white p-5 rounded-xl shadow-sm border border-slate-200 space-y-3">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs text-gray-600">
                        <label className="space-y-1">
                            <span>卡盒代號 *（例：IMPH、1307）</span>
                            <input value={code} onChange={(e) => setCode(e.target.value.trim())} className={field} />
                            <span className="block text-[11px] text-gray-500">
                                建議用卡號「-」前面那段（卡號 IMPH-JP001 → IMPH），匯入卡表時直接用代號就找得到 wiki 頁面。建立後不能修改。
                            </span>
                        </label>
                        <label className="space-y-1">
                            <span>卡盒名稱 *</span>
                            <input value={name} onChange={(e) => setName(e.target.value)} className={field} />
                        </label>
                        <label className="space-y-1">
                            <span>發售日 *（大廳依發售日排序）</span>
                            <input type="date" value={releaseDate} onChange={(e) => setReleaseDate(e.target.value)} className={field} />
                        </label>
                        <div />
                        <label className="space-y-1">
                            <span>預購開放時間 *</span>
                            <input type="datetime-local" value={openAt} onChange={(e) => setOpenAt(e.target.value)} className={field} />
                        </label>
                        <label className="space-y-1">
                            <span>預購截止時間 *</span>
                            <input type="datetime-local" value={closeAt} onChange={(e) => setCloseAt(e.target.value)} className={field} />
                        </label>
                    </div>
                    {error && <p className="text-xs text-amber-700">{error}</p>}
                    <p className="text-[10px] text-gray-400">
                        建立後是「準備中」，玩家看不到；匯入卡表後到卡盒設定按「公開給玩家」才會出現在大廳，開放時間到了才能下單。
                    </p>
                    <button
                        onClick={handleCreate}
                        disabled={!ready || saving}
                        className="w-full bg-slate-800 text-white py-2 rounded-lg font-bold text-sm disabled:opacity-40"
                    >
                        {saving ? '建立中...' : '建立卡盒並前往設定'}
                    </button>
                </section>
            </div>
        </main>
    )
}
