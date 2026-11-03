'use client'

import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { useParams } from 'next/navigation'

// 開盒配卡頁（給老闆在開盒現場用手機看）
// 1. 開盒對照：依卡號 → 稀有度列出有人預購的品項與需求張數，邊開邊喊
// 2. 填開出張數：全部開完分類後，在每一行填實際開出張數
// 3. 公布配卡：依號碼牌順序自動分配，玩家在卡盒頁看到自己配到 / 沒配到哪些卡

type Row = {
    skuId: number
    cardNumber: string
    name: string
    rarity: string
    pulledQty: number | null
    tickets: any[]
}

async function loadBox(code: string): Promise<{ box: any; error: string }> {
    try {
        const res = await fetch(`/api/admin/allocate?code=${encodeURIComponent(code)}`)
        const data = await res.json()
        return data.success ? { box: data.box, error: '' } : { box: null, error: data.error }
    } catch (e) {
        console.error(e)
        return { box: null, error: '載入失敗，請稍後再試' }
    }
}

function userName(user: any) {
    return user.groupNickname || user.lineDisplayName
}

export default function Opening() {
    const { code } = useParams<{ code: string }>()
    const [box, setBox] = useState<any>(null)
    const [error, setError] = useState('')
    const [loading, setLoading] = useState(true)
    const [drafts, setDrafts] = useState<Record<number, string>>({})
    const [saving, setSaving] = useState(false)
    const [showEmpty, setShowEmpty] = useState(false)

    const apply = (result: Awaited<ReturnType<typeof loadBox>>) => {
        setBox(result.box)
        setError(result.error)
        setDrafts({})
        setLoading(false)
    }

    useEffect(() => {
        let ignore = false
        loadBox(code).then((result) => {
            if (!ignore) apply(result)
        })
        return () => {
            ignore = true
        }
    }, [code])

    // 攤平成「一個品項一行」，卡號已由 API 排序，稀有度維持匯入順序
    const rows: Row[] = useMemo(
        () =>
            (box?.cards ?? []).flatMap((card: any) =>
                card.skus.map((sku: any) => ({
                    skuId: sku.id,
                    cardNumber: card.cardNumber,
                    name: card.name,
                    rarity: sku.rarity,
                    pulledQty: sku.pulledQty,
                    tickets: sku.tickets,
                }))
            ),
        [box]
    )
    const demandRows = rows.filter((r) => r.tickets.length > 0)
    const emptyRows = rows.filter((r) => r.tickets.length === 0)
    const totalDemand = demandRows.reduce((sum, r) => sum + r.tickets.length, 0)

    const isClosed = box ? new Date() > new Date(box.closeAt) : false
    const isPublished = !!box?.allocatedAt

    // 輸入框的值：有改過用草稿，沒改過用資料庫的值
    const inputValue = (r: Row) => drafts[r.skuId] ?? (r.pulledQty === null ? '' : String(r.pulledQty))
    const pulledOf = (r: Row) => {
        const v = inputValue(r)
        return v === '' ? null : Number(v)
    }
    const filledCount = demandRows.filter((r) => pulledOf(r) !== null).length
    const dirty = Object.keys(drafts).length > 0

    const save = async () => {
        const items = Object.entries(drafts).map(([skuId, v]) => ({
            skuId: Number(skuId),
            pulledQty: v === '' ? null : Number(v),
        }))
        if (items.length === 0) return true
        const res = await fetch(`/api/admin/boxes/${encodeURIComponent(code)}/allocation`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ items }),
        })
        const data = await res.json()
        if (!data.success) {
            alert('儲存失敗: ' + data.error)
            return false
        }
        return true
    }

    const handleSave = async () => {
        setSaving(true)
        try {
            if (await save()) apply(await loadBox(code))
        } catch (e) {
            console.error(e)
            alert('儲存請求失敗，請確認網路狀態')
        } finally {
            setSaving(false)
        }
    }

    const handlePublish = async () => {
        const msg = isPublished
            ? '已經公布過配卡結果，確定要依目前的開出張數重新計算並公布？玩家看到的結果會跟著改變。'
            : '確定公布配卡結果？公布後玩家就能在卡盒頁看到自己配到哪些卡。'
        if (!confirm(msg)) return
        setSaving(true)
        try {
            if (!(await save())) return
            const res = await fetch(`/api/admin/boxes/${encodeURIComponent(code)}/allocation`, { method: 'POST' })
            const data = await res.json()
            alert(data.success ? data.message : '公布失敗: ' + data.error)
            apply(await loadBox(code))
        } catch (e) {
            console.error(e)
            alert('公布請求失敗，請確認網路狀態')
        } finally {
            setSaving(false)
        }
    }

    // 公布後：依會員整理配到 / 沒配到的卡，方便老闆分卡
    type MemberResult = { id: string; name: string; got: string[]; missed: string[] }
    const members = ((): MemberResult[] => {
        if (!isPublished) return []
        const map = new Map<string, MemberResult>()
        for (const r of demandRows) {
            for (const t of r.tickets) {
                const user = t.order.user
                const entry: MemberResult = map.get(user.id) ?? { id: user.id, name: userName(user), got: [], missed: [] }
                const label = `${r.cardNumber} ${r.name}（${r.rarity}）#${t.ticketNo}`
                if (t.isAllocated) entry.got.push(label)
                else entry.missed.push(label)
                map.set(user.id, entry)
            }
        }
        return [...map.values()].sort((a, b) => a.name.localeCompare(b.name))
    })()

    if (loading) return <div className="p-8 text-center text-gray-500">載入開盒資料中...</div>

    if (error || !box) {
        return (
            <div className="p-8 text-center space-y-4">
                <p className="text-gray-500">{error || '找不到此卡盒'}</p>
                <Link href="/admin" className="text-emerald-600 underline text-sm">回到後台</Link>
            </div>
        )
    }

    return (
        <main className="min-h-screen bg-gray-100 pb-28 text-gray-800">
            <header className="bg-slate-800 text-white p-4 shadow-md sticky top-0 z-10 flex justify-between items-center">
                <div>
                    <h1 className="text-lg font-bold">🎴 {box.code} 開盒配卡</h1>
                    <p className="text-xs text-slate-300">
                        有人預購 {demandRows.length} 項・共 {totalDemand} 張・已填 {filledCount}/{demandRows.length}
                    </p>
                </div>
                <Link href="/admin" className="text-xs bg-slate-700 px-3 py-1.5 rounded font-medium hover:bg-slate-600">
                    ← 後台
                </Link>
            </header>

            <div className="max-w-md mx-auto p-3 space-y-4">
                {!isClosed && (
                    <div className="bg-amber-50 border border-amber-200 text-amber-800 text-sm p-3 rounded-lg">
                        尚未截單（{new Date(box.closeAt).toLocaleString()}），需求張數可能還會變動，截單後才能公布配卡。
                    </div>
                )}
                {isPublished && (
                    <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 text-sm p-3 rounded-lg">
                        已於 {new Date(box.allocatedAt).toLocaleString()} 公布配卡結果。修改開出張數後需再按一次公布。
                    </div>
                )}

                {/* 開盒對照 + 開出張數 */}
                <section className="bg-white rounded-xl shadow-sm divide-y">
                    <div className="grid grid-cols-[1fr_auto_auto] gap-2 px-3 py-2 text-[11px] text-gray-400 font-bold">
                        <span>卡號 / 卡名</span>
                        <span className="w-12 text-center">需求</span>
                        <span className="w-16 text-center">開出</span>
                    </div>
                    {demandRows.length === 0 && (
                        <p className="text-sm text-gray-400 text-center py-6">此卡盒目前沒有任何預購。</p>
                    )}
                    {demandRows.map((r) => {
                        const pulled = pulledOf(r)
                        const diff = pulled === null ? null : pulled - r.tickets.length
                        return (
                            <div key={r.skuId} className="grid grid-cols-[1fr_auto_auto] gap-2 items-center px-3 py-2.5">
                                <div className="min-w-0">
                                    <div className="text-xs text-gray-500">
                                        {r.cardNumber}
                                        <span className="ml-1.5 font-bold bg-slate-200 text-slate-700 px-1.5 rounded">{r.rarity}</span>
                                    </div>
                                    <div className="font-bold text-sm truncate">{r.name}</div>
                                    {diff !== null && diff < 0 && (
                                        <div className="text-[11px] text-red-600 font-bold">缺 {-diff} 張</div>
                                    )}
                                    {diff !== null && diff > 0 && (
                                        <div className="text-[11px] text-emerald-600">多 {diff} 張</div>
                                    )}
                                </div>
                                <span className="w-12 text-center text-2xl font-black text-emerald-600">{r.tickets.length}</span>
                                <input
                                    type="number"
                                    inputMode="numeric"
                                    min={0}
                                    value={inputValue(r)}
                                    onChange={(e) => setDrafts((prev) => ({ ...prev, [r.skuId]: e.target.value }))}
                                    aria-label={`${r.cardNumber} ${r.rarity} 開出張數`}
                                    className={`w-16 h-11 text-center text-lg font-bold border rounded-lg ${
                                        diff !== null && diff < 0 ? 'border-red-300 bg-red-50' : 'bg-gray-50'
                                    }`}
                                />
                            </div>
                        )
                    })}
                </section>

                {/* 無人預購 */}
                {emptyRows.length > 0 && (
                    <section className="bg-white rounded-xl shadow-sm">
                        <button
                            onClick={() => setShowEmpty((v) => !v)}
                            className="w-full flex justify-between px-3 py-3 text-sm text-gray-500"
                        >
                            <span>無人預購（{emptyRows.length} 項）</span>
                            <span>{showEmpty ? '收合 ▲' : '展開 ▼'}</span>
                        </button>
                        {showEmpty && (
                            <div className="divide-y border-t text-xs text-gray-500">
                                {emptyRows.map((r) => (
                                    <div key={r.skuId} className="px-3 py-1.5">
                                        {r.cardNumber} <span className="font-bold">{r.rarity}</span> {r.name}
                                    </div>
                                ))}
                            </div>
                        )}
                    </section>
                )}

                {/* 公布後：依會員分卡 */}
                {isPublished && (
                    <section className="space-y-2">
                        <h2 className="font-bold text-gray-700">📦 依會員分卡</h2>
                        {members.map((m) => (
                            <div key={m.id} className="bg-white rounded-xl shadow-sm p-3 space-y-1.5">
                                <div className="flex justify-between items-center">
                                    <span className="font-bold">{m.name}</span>
                                    <span className="text-xs text-gray-500">
                                        配到 <strong className="text-emerald-600">{m.got.length}</strong>
                                        {m.missed.length > 0 && (
                                            <> ・未配到 <strong className="text-red-600">{m.missed.length}</strong></>
                                        )}
                                    </span>
                                </div>
                                <ul className="text-xs space-y-0.5">
                                    {m.got.map((g) => (
                                        <li key={g}>✅ {g}</li>
                                    ))}
                                    {m.missed.map((g) => (
                                        <li key={g} className="text-gray-400 line-through">❌ {g}</li>
                                    ))}
                                </ul>
                            </div>
                        ))}
                    </section>
                )}
            </div>

            {/* 底部操作列 */}
            <div className="fixed bottom-0 inset-x-0 bg-white border-t shadow-lg p-3">
                <div className="max-w-md mx-auto flex gap-2">
                    <button
                        onClick={handleSave}
                        disabled={saving || !dirty}
                        className="flex-1 bg-slate-200 text-slate-800 py-3 rounded-lg font-bold text-sm disabled:opacity-50"
                    >
                        {saving ? '處理中...' : '💾 儲存張數'}
                    </button>
                    <button
                        onClick={handlePublish}
                        disabled={saving || !isClosed || demandRows.length === 0}
                        className="flex-1 bg-emerald-600 text-white py-3 rounded-lg font-bold text-sm disabled:opacity-50"
                    >
                        {isPublished ? '🔄 重新公布' : '📢 公布配卡'}
                    </button>
                </div>
            </div>
        </main>
    )
}
