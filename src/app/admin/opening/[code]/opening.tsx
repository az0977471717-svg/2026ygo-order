'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useParams } from 'next/navigation'
import AdminHeader, { adminHome } from '../../admin-header'
import { loadEmptySkus, loadSkus, type SkuResult, type SkuRow } from '../../sku-rows'

// 開盒配卡頁（給老闆在開盒現場用手機看）
// 1. 開盒對照：依卡號 → 稀有度列出有人訂購的品項與需求張數，邊開邊喊
// 2. 填開出張數：全部開完分類後，在每一行填實際開出張數
// 3. 公布配卡：依號碼牌順序自動分配，玩家在卡盒頁看到自己配到 / 沒配到哪些卡
// 只載入有人訂購的品項；無人訂購的品項展開才載入
// 公布後給管理員分卡用的「分卡清單」是獨立頁面（/admin/orders/[code]）

export default function Opening() {
    const { code } = useParams<{ code: string }>()
    const [result, setResult] = useState<SkuResult | null>(null)
    const [drafts, setDrafts] = useState<Record<number, string>>({})
    const [saving, setSaving] = useState(false)
    const [emptyRows, setEmptyRows] = useState<SkuRow[] | null>(null)
    const [showEmpty, setShowEmpty] = useState(false)

    const apply = (r: SkuResult) => {
        setResult(r)
        setDrafts({})
    }

    useEffect(() => {
        let ignore = false
        loadSkus(code).then((r) => {
            if (!ignore) setResult(r)
        })
        return () => {
            ignore = true
        }
    }, [code])

    const toggleEmpty = async () => {
        const next = !showEmpty
        setShowEmpty(next)
        if (next && emptyRows === null) setEmptyRows(await loadEmptySkus(code))
    }

    const box = result?.box ?? null
    const demandRows = result?.rows ?? []
    const totalDemand = demandRows.reduce((sum, r) => sum + r.demand, 0)
    const isClosed = box ? new Date() > new Date(box.closeAt) : false
    const isPublished = !!box?.allocatedAt

    // 輸入框的值：有改過用草稿，沒改過用資料庫的值
    const inputValue = (r: SkuRow) => drafts[r.skuId] ?? (r.pulledQty === null ? '' : String(r.pulledQty))
    const pulledOf = (r: SkuRow) => {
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
            if (await save()) apply(await loadSkus(code))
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
            apply(await loadSkus(code))
        } catch (e) {
            console.error(e)
            alert('公布請求失敗，請確認網路狀態')
        } finally {
            setSaving(false)
        }
    }

    if (!result) return <div className="p-8 text-center text-gray-500">載入開盒資料中...</div>

    if (result.error || !box) {
        return (
            <main className="min-h-screen bg-gray-100 text-gray-800">
                <AdminHeader title="🎴 開盒配卡" backHref={adminHome(code)} />
                <p className="p-8 text-center text-gray-500">{result.error || '找不到此卡盒'}</p>
            </main>
        )
    }

    return (
        <main className="min-h-screen bg-gray-100 pb-28 text-gray-800">
            <AdminHeader
                title={`🎴 ${box.code} 開盒配卡`}
                subtitle={`有人訂購 ${demandRows.length} 項・共 ${totalDemand} 張・已填 ${filledCount}/${demandRows.length}`}
                backHref={adminHome(code)}
            />

            <div className="max-w-md mx-auto p-3 space-y-4">
                {!isClosed && (
                    <div className="bg-amber-50 border border-amber-200 text-amber-800 text-sm p-3 rounded-lg">
                        尚未截單（{new Date(box.closeAt).toLocaleString()}），需求張數可能還會變動，截單後才能公布配卡。
                    </div>
                )}
                {isClosed && !isPublished && (
                    <div className="bg-yellow-50 border border-yellow-300 text-yellow-800 text-sm p-3 rounded-lg">
                        目前為加購期間，公布配卡後就無法再加購。
                    </div>
                )}
                {isPublished && box.allocatedAt && (
                    <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 text-sm p-3 rounded-lg space-y-2">
                        <p>已於 {new Date(box.allocatedAt).toLocaleString()} 公布配卡結果。修改開出張數後需再按一次公布。</p>
                        <Link
                            href={`/admin/orders/${encodeURIComponent(box.code)}`}
                            className="block text-center bg-emerald-600 text-white py-2 rounded-lg font-bold"
                        >
                            📋 前往分卡清單 →
                        </Link>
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
                        <p className="text-sm text-gray-400 text-center py-6">此卡盒目前沒有任何訂購。</p>
                    )}
                    {demandRows.map((r) => {
                        const pulled = pulledOf(r)
                        const diff = pulled === null ? null : pulled - r.demand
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
                                <span className="w-12 text-center text-2xl font-black text-emerald-600">{r.demand}</span>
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

                {/* 無人訂購：展開才載入 */}
                {box.emptyCount > 0 && (
                    <section className="bg-white rounded-xl shadow-sm">
                        <button onClick={toggleEmpty} className="w-full flex justify-between px-3 py-3 text-sm text-gray-500">
                            <span>無人訂購（{box.emptyCount} 項）</span>
                            <span>{showEmpty ? '收合 ▲' : '展開 ▼'}</span>
                        </button>
                        {showEmpty && (
                            <div className="divide-y border-t text-xs text-gray-500">
                                {emptyRows === null ? (
                                    <p className="px-3 py-2 text-gray-400">載入中...</p>
                                ) : (
                                    emptyRows.map((r) => (
                                        <div key={r.skuId} className="px-3 py-1.5">
                                            {r.cardNumber} <span className="font-bold">{r.rarity}</span> {r.name}
                                        </div>
                                    ))
                                )}
                            </div>
                        )}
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
