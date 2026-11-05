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
// 只載入有人訂購的品項；無人訂購的品項展開才載入，也可以填開出張數（開出的全部算剩卡）
// 公布後調低開出張數必須填寫原因，玩家在「我的訂單」看得到
// 公布後給管理員分卡用的「分卡清單」是獨立頁面（/admin/orders/[code]）
// 準備中（沒有公開給群友）的卡盒：不開團、只上露天，只填開出張數，不能公布配卡（公布會讓卡盒出現在大廳），
// 填好後到「露天批量上架」導出，數量 = 開出張數
// 加速：「未填的帶入需求張數」先把有人訂購、還沒填的品項填成需求張數，再逐項改不符合的
// - 預填的列標黃色、寫「預填」，手動改過或按「✓」確認後才消失；公布配卡前還有沒確認的會提醒
// - 預填等於「剛好夠分、沒有剩卡」：開出比較多要拿去賣的，記得再補上實際張數
// - 預填標記存在這台裝置的瀏覽器（sessionStorage），儲存張數、重新整理後仍保留到確認為止

const prefillKey = (code: string) => `opening-prefilled-${code}`
function readPrefilled(code: string): number[] {
    try {
        const raw = sessionStorage.getItem(prefillKey(code))
        return raw ? JSON.parse(raw) : []
    } catch {
        return []
    }
}
function writePrefilled(code: string, ids: number[]) {
    try {
        if (ids.length === 0) sessionStorage.removeItem(prefillKey(code))
        else sessionStorage.setItem(prefillKey(code), JSON.stringify(ids))
    } catch {
        // 無痕模式等無法儲存時，只是重新整理後黃色標記會消失
    }
}

export default function Opening() {
    const { code } = useParams<{ code: string }>()
    const [result, setResult] = useState<SkuResult | null>(null)
    const [drafts, setDrafts] = useState<Record<number, string>>({})
    const [saving, setSaving] = useState(false)
    const [emptyRows, setEmptyRows] = useState<SkuRow[] | null>(null)
    const [showEmpty, setShowEmpty] = useState(false)

    // 公布後調低開出張數時的原因（必填）
    const [reason, setReason] = useState('')
    // 預填（帶入需求張數）還沒確認的品項
    const [prefilled, setPrefilledState] = useState<number[]>([])
    const setPrefilled = (update: (prev: number[]) => number[]) =>
        setPrefilledState((prev) => {
            const next = update(prev)
            writePrefilled(code, next)
            return next
        })

    const apply = (r: SkuResult) => {
        setResult(r)
        setDrafts({})
        setReason('')
        // 無人訂購的清單也可能變動（剛填了張數、或有人買了剩卡），清掉後由下方 effect 重新載入
        setEmptyRows(null)
    }

    // 展開中且還沒有資料（第一次展開或剛儲存完）時載入無人訂購的品項
    useEffect(() => {
        if (!showEmpty || emptyRows !== null) return
        let ignore = false
        loadEmptySkus(code).then((rows) => {
            if (!ignore) setEmptyRows(rows ?? [])
        })
        return () => {
            ignore = true
        }
    }, [showEmpty, emptyRows, code])

    useEffect(() => {
        let ignore = false
        loadSkus(code).then((r) => {
            if (ignore) return
            setResult(r)
            setPrefilledState(readPrefilled(code))
            // 準備中的卡盒沒有人訂購，品項都在「無人訂購」，直接展開
            if (r.box?.status === 'DRAFT') setShowEmpty(true)
        })
        return () => {
            ignore = true
        }
    }, [code])

    const toggleEmpty = () => setShowEmpty((v) => !v)

    const box = result?.box ?? null
    const demandRows = result?.rows ?? []
    const totalDemand = demandRows.reduce((sum, r) => sum + r.demand, 0)
    const isClosed = box ? new Date() > new Date(box.closeAt) : false
    const isPublished = !!box?.allocatedAt
    const isDraft = box?.status === 'DRAFT'

    // 輸入框的值：有改過用草稿，沒改過用資料庫的值
    const inputValue = (r: SkuRow) => drafts[r.skuId] ?? (r.pulledQty === null ? '' : String(r.pulledQty))
    const pulledOf = (r: SkuRow) => {
        const v = inputValue(r)
        return v === '' ? null : Number(v)
    }
    // 開出張數輸入框（有人訂購、無人訂購共用）；short = 開出比需求少，標成紅色
    const isPrefilled = (r: SkuRow) => prefilled.includes(r.skuId)
    const confirmPrefill = (r: SkuRow) => setPrefilled((prev) => prev.filter((id) => id !== r.skuId))
    const pulledInput = (r: SkuRow, short = false) => (
        <input
            type="number"
            inputMode="numeric"
            min={0}
            value={inputValue(r)}
            onChange={(e) => {
                setDrafts((prev) => ({ ...prev, [r.skuId]: e.target.value }))
                // 手動改過就算確認了
                if (isPrefilled(r)) confirmPrefill(r)
            }}
            aria-label={`${r.cardNumber} ${r.rarity} 開出張數`}
            className={`w-16 h-11 text-center text-lg font-bold border rounded-lg ${
                short ? 'border-red-300 bg-red-50' : isPrefilled(r) ? 'border-amber-300 bg-amber-50' : 'bg-gray-50'
            }`}
        />
    )
    // 有人訂購、還沒填開出張數的品項 → 填成需求張數（只填進輸入框，按「儲存張數」才生效）
    const unfilledDemand = demandRows.filter((r) => inputValue(r) === '')
    const prefillDemand = () => {
        if (unfilledDemand.length === 0) return
        setDrafts((prev) => ({ ...prev, ...Object.fromEntries(unfilledDemand.map((r) => [r.skuId, String(r.demand)])) }))
        setPrefilled((prev) => [...new Set([...prev, ...unfilledDemand.map((r) => r.skuId)])])
    }
    // 還沒確認的預填（只算目前清單上、值仍是需求張數的）
    const pendingPrefill = demandRows.filter((r) => isPrefilled(r) && pulledOf(r) === r.demand)
    const filledCount = demandRows.filter((r) => pulledOf(r) !== null).length
    const dirty = Object.keys(drafts).length > 0
    // 公布後調低（含清空）開出張數的品項：必須填寫原因，玩家在「我的訂單」看得到
    const decreasedRows = isPublished
        ? [...demandRows, ...(emptyRows ?? [])].filter((r) => {
              const next = pulledOf(r)
              return r.pulledQty !== null && (next === null || next < r.pulledQty)
          })
        : []
    const needReason = decreasedRows.length > 0
    const reasonMissing = needReason && !reason.trim()

    const save = async () => {
        const items = Object.entries(drafts).map(([skuId, v]) => ({
            skuId: Number(skuId),
            pulledQty: v === '' ? null : Number(v),
        }))
        if (items.length === 0) return true
        const res = await fetch(`/api/admin/boxes/${encodeURIComponent(code)}/allocation`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ items, reason: needReason ? reason.trim() : undefined }),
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
        const prefillWarn =
            pendingPrefill.length > 0
                ? `⚠️ 還有 ${pendingPrefill.length} 項是預填的需求張數、沒有確認過（黃色）：\n` +
                  pendingPrefill
                      .slice(0, 10)
                      .map((r) => `${r.cardNumber} ${r.rarity} × ${r.demand}`)
                      .join('\n') +
                  (pendingPrefill.length > 10 ? '\n…' : '') +
                  '\n確定實際開出這麼多？\n\n'
                : ''
        const msg =
            prefillWarn +
            (isPublished
                ? '已經公布過配卡結果，確定要依目前的開出張數重新計算並公布？玩家看到的結果會跟著改變。'
                : '確定公布配卡結果？公布後玩家就能在卡盒頁看到自己配到哪些卡。')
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
        <main className={`min-h-screen bg-gray-100 text-gray-800 ${needReason ? 'pb-48' : 'pb-28'}`}>
            <AdminHeader
                title={`🎴 ${box.code} 開盒配卡`}
                subtitle={`有人訂購 ${demandRows.length} 項・共 ${totalDemand} 張・已填 ${filledCount}/${demandRows.length}`}
                backHref={adminHome(code)}
            />

            <div className="max-w-md mx-auto p-3 space-y-4">
                {isDraft && (
                    <div className="bg-sky-50 border border-sky-200 text-sky-900 text-sm p-3 rounded-lg space-y-2">
                        <p>
                            這盒<strong>還沒公開給群友</strong>（準備中）。只上露天、不開團的話，在下方填好開出張數後按「儲存張數」，
                            再到露天批量上架導出，數量 = 開出張數。
                        </p>
                        <p className="text-xs">要開團的話請先到卡盒設定「公開給玩家」；準備中的卡盒不能公布配卡（公布後卡盒會出現在大廳）。</p>
                        <Link
                            href={`/admin/ruten/${encodeURIComponent(box.code)}`}
                            className="block text-center bg-sky-600 text-white py-2 rounded-lg font-bold"
                        >
                            🛒 前往露天批量上架 →
                        </Link>
                    </div>
                )}
                {!isDraft && !isClosed && (
                    <div className="bg-amber-50 border border-amber-200 text-amber-800 text-sm p-3 rounded-lg">
                        尚未截單（{new Date(box.closeAt).toLocaleString()}），需求張數可能還會變動，截單後才能公布配卡。
                    </div>
                )}
                {!isDraft && isClosed && !isPublished && (
                    <div className="bg-yellow-50 border border-yellow-300 text-yellow-800 text-sm p-3 rounded-lg">
                        目前為加購期間，公布配卡後就無法再加購。
                    </div>
                )}
                {isPublished && box.allocatedAt && (
                    <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 text-sm p-3 rounded-lg space-y-2">
                        <p>已於 {new Date(box.allocatedAt).toLocaleString()} 公布配卡結果。</p>
                        <p className="text-xs">
                            只調整剩卡張數（例如剩卡從其他管道賣出）按「儲存張數」即可；要重新分配配到的卡才需要「重新公布」。
                            調低開出張數時必須填寫原因，群友會在「我的訂單」看到。
                        </p>
                        <Link
                            href={`/admin/orders/${encodeURIComponent(box.code)}`}
                            className="block text-center bg-emerald-600 text-white py-2 rounded-lg font-bold"
                        >
                            📋 前往分卡清單 →
                        </Link>
                    </div>
                )}

                {/* 加速：未填的先帶入需求張數，再逐項改不符合的 */}
                {!isDraft && demandRows.length > 0 && (
                    <div className="bg-white rounded-xl shadow-sm p-3 space-y-2">
                        <button
                            onClick={prefillDemand}
                            disabled={saving || unfilledDemand.length === 0}
                            className="w-full bg-amber-500 text-white py-2 rounded-lg font-bold text-sm disabled:opacity-40"
                        >
                            {unfilledDemand.length > 0 ? `⚡ 未填的 ${unfilledDemand.length} 項帶入需求張數` : '⚡ 有人訂購的都填好了'}
                        </button>
                        <p className="text-[11px] text-gray-500">
                            先填成需求張數（黃色＝預填），再改開出不一樣的：<strong className="text-red-600">開出比較少的一定要改</strong>，
                            否則會分出不存在的卡；開出比較多、要拿去賣的，記得補上實際張數。張數正確就按「✓」確認。
                        </p>
                        {pendingPrefill.length > 0 && (
                            <p className="text-[11px] font-bold text-amber-800">還有 {pendingPrefill.length} 項預填沒確認</p>
                        )}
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
                        <p className="text-sm text-gray-400 text-center py-6">
                            {isDraft ? '準備中的卡盒沒有訂購，請在下方「無人訂購」填開出張數。' : '此卡盒目前沒有任何訂購。'}
                        </p>
                    )}
                    {demandRows.map((r) => {
                        const pulled = pulledOf(r)
                        const diff = pulled === null ? null : pulled - r.demand
                        return (
                            <div
                                key={r.skuId}
                                className={`grid grid-cols-[1fr_auto_auto] gap-2 items-center px-3 py-2.5 ${isPrefilled(r) ? 'bg-amber-50' : ''}`}
                            >
                                <div className="min-w-0">
                                    <div className="text-xs text-gray-500">
                                        {r.cardNumber}
                                        <span className="ml-1.5 font-bold bg-slate-200 text-slate-700 px-1.5 rounded">{r.rarity}</span>
                                    </div>
                                    <div className="font-bold text-sm truncate">{r.name}</div>
                                    {isPrefilled(r) && (
                                        <div className="flex items-center gap-2 text-[11px] text-amber-800">
                                            <span>預填（需求張數）</span>
                                            <button
                                                onClick={() => confirmPrefill(r)}
                                                aria-label={`${r.cardNumber} ${r.rarity} 確認開出張數正確`}
                                                className="font-bold border border-amber-300 bg-white px-1.5 rounded"
                                            >
                                                ✓ 正確
                                            </button>
                                        </div>
                                    )}
                                    {diff !== null && diff < 0 && (
                                        <div className="text-[11px] text-red-600 font-bold">缺 {-diff} 張</div>
                                    )}
                                    {diff !== null && diff > 0 && (
                                        <div className="text-[11px] text-emerald-600">多 {diff} 張</div>
                                    )}
                                </div>
                                <span className="w-12 text-center text-2xl font-black text-emerald-600">{r.demand}</span>
                                {pulledInput(r, diff !== null && diff < 0)}
                            </div>
                        )
                    })}
                </section>

                {/* 無人訂購：展開才載入；開出的張數全部算剩卡（可剩卡加購、導出露天） */}
                {box.emptyCount > 0 && (
                    <section className="bg-white rounded-xl shadow-sm">
                        <button onClick={toggleEmpty} className="w-full flex justify-between px-3 py-3 text-sm text-gray-500">
                            <span>無人訂購（{box.emptyCount} 項）</span>
                            <span>{showEmpty ? '收合 ▲' : '展開 ▼'}</span>
                        </button>
                        {showEmpty && (
                            <div className="divide-y border-t">
                                <p className="px-3 py-2 text-[11px] text-gray-400">
                                    {isDraft
                                        ? '有開出的話填上張數，儲存後可到露天批量上架導出（數量 = 開出張數）。'
                                        : '有開出的話填上張數，公布配卡後全部算剩卡，可剩卡加購、導出露天。'}
                                </p>
                                {emptyRows === null ? (
                                    <p className="px-3 py-2 text-xs text-gray-400">載入中...</p>
                                ) : (
                                    emptyRows.map((r) => (
                                        <div key={r.skuId} className="grid grid-cols-[1fr_auto] gap-2 items-center px-3 py-2">
                                            <div className="min-w-0">
                                                <div className="text-xs text-gray-500">
                                                    {r.cardNumber}
                                                    <span className="ml-1.5 font-bold bg-slate-200 text-slate-700 px-1.5 rounded">{r.rarity}</span>
                                                </div>
                                                <div className="text-sm truncate">{r.name}</div>
                                            </div>
                                            {pulledInput(r)}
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
                {/* 公布後調低開出張數：一定要填原因才能儲存 */}
                {needReason && (
                    <div className="max-w-md mx-auto mb-2 space-y-1">
                        <label className="block text-xs font-bold text-amber-800">
                            調低開出張數的原因（必填，群友看得到）：
                            {decreasedRows.map((r) => `${r.cardNumber} ${r.rarity}`).join('、')}
                        </label>
                        <input
                            value={reason}
                            onChange={(e) => setReason(e.target.value)}
                            maxLength={200}
                            placeholder="例：剩卡已於面交售出、張數填錯更正"
                            className={`w-full text-sm border rounded-lg px-3 py-2 ${reasonMissing ? 'border-amber-400 bg-amber-50' : 'bg-gray-50'}`}
                        />
                    </div>
                )}
                <div className="max-w-md mx-auto flex gap-2">
                    <button
                        onClick={handleSave}
                        disabled={saving || !dirty || reasonMissing}
                        className="flex-1 bg-slate-200 text-slate-800 py-3 rounded-lg font-bold text-sm disabled:opacity-50"
                    >
                        {saving ? '處理中...' : '💾 儲存張數'}
                    </button>
                    {isDraft ? (
                        <Link
                            href={`/admin/ruten/${encodeURIComponent(box.code)}`}
                            className={`flex-1 text-center bg-sky-600 text-white py-3 rounded-lg font-bold text-sm ${dirty ? 'pointer-events-none opacity-50' : ''}`}
                            aria-disabled={dirty}
                            title={dirty ? '請先儲存張數' : undefined}
                        >
                            🛒 露天上架
                        </Link>
                    ) : (
                        <button
                            onClick={handlePublish}
                            disabled={saving || !isClosed || demandRows.length === 0 || reasonMissing}
                            className="flex-1 bg-emerald-600 text-white py-3 rounded-lg font-bold text-sm disabled:opacity-50"
                        >
                            {isPublished ? '🔄 重新公布' : '📢 公布配卡'}
                        </button>
                    )}
                </div>
            </div>
        </main>
    )
}
