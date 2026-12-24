'use client'

import { useEffect, useState } from 'react'
import { useParams } from 'next/navigation'
import AdminHeader, { adminHome } from '@/app/admin/_components/admin-header'
import { loadEmptySkus, loadSkus, type SkuResult, type SkuRow } from '@/app/admin/_components/sku-rows'
import { useJumpToRow } from '@/app/admin/_components/use-jump-to-row'
import { useIsAdmin } from '@/app/admin/_components/use-role'
import { useLeaveGuard } from '@/app/admin/_components/use-leave-guard'
import PriceLockBanner from './price-lock-banner'
import PriceSearchPanel from './price-search-panel'
import BatchPriceForm from './batch-price-form'
import PriceRow, { type Repricing } from './price-row'
import PlayerBillsTab from './player-bills-tab'
import { ask, notify } from '@/app/_components/dialog'
import { isEarlyLock, priceLockDenial, priceUnlockDenial } from '@/lib/box/price-lock-rules'
import { formatReturnDeadline, returnDeadline } from '@/lib/returns/return-deadline'
import { notifyAdminNavChanged } from '@/app/admin/_components/admin-nav'

// 後台定價與費用頁
// 1. 定價：為每個品項（卡 × 稀有度）設定單價；無人訂購的品項展開才載入
//    批量定價：依稀有度一次填入價格（只填進草稿），個別要改的再自行修改，最後一起儲存
//    跳到卡號：輸入卡號（可只打後幾碼）或卡名，下方即時列出最多 5 個符合的品項；
//             品項少（≤ 5）的稀有度有快捷鈕，點了列出那幾張卡；跳過去後該品項對齊頂部並選取價格欄
//    搜尋與批量定價放在同一個固定面板，捲到哪裡都能用；批量定價可收合
//    跳到卡片後在面板裡直接改價（面板在畫面最上方，手機鍵盤彈出也不會蓋住），並自動收起批量定價讓面板變矮
//    定版：價格確定後按「定版」，玩家才能結帳；定版後不能直接改價，
//          要用每列的「改價」（填原因），已結帳的玩家若因降價多付，會自動記一筆退款到財務
// 2. 依玩家：每位玩家一行摘要（切到這個分頁才載入），點開才載入該玩家的單卡明細
//    已結帳的玩家收在下方折疊區，展開後一樣點玩家才看明細
//
// 這個檔案管品項資料、價格草稿、儲存 / 定版 / 改價；畫面區塊拆在同資料夾：
// price-lock-banner、price-search-panel（固定面板，含 batch-price-form）、price-row（含改價表單）、player-bills-tab

export default function Bills() {
    const { code } = useParams<{ code: string }>()
    const [result, setResult] = useState<SkuResult | null>(null)
    // null = 還沒切過：網址帶 #players（財務頁「去確認」收款）時開「依玩家」，否則開定價
    const [pickedTab, setTab] = useState<'price' | 'player' | null>(null)
    const tab = pickedTab ?? (typeof window !== 'undefined' && window.location.hash === '#players' ? 'player' : 'price')
    const [drafts, setDrafts] = useState<Record<number, string>>({})
    const [saving, setSaving] = useState(false)
    const [emptyRows, setEmptyRows] = useState<SkuRow[] | null>(null)
    const [emptyStatus, setEmptyStatus] = useState<'idle' | 'loading' | 'error' | 'loaded'>('idle')
    const [showEmpty, setShowEmpty] = useState(false)
    const [onlyUnpriced, setOnlyUnpriced] = useState(false)
    // 跨截單點自動解鎖「定版價格」，無需手動重整
    const [phaseNow, setPhaseNow] = useState<Date | undefined>(undefined)
    // 改價後玩家金額會變：換這個數字讓「依玩家」分頁重設，下次切過去重新載入
    const [playersVersion, setPlayersVersion] = useState(0)
    // 定版後改價：正在改價的品項
    const [repricing, setRepricing] = useState<Repricing | null>(null)
    const [busy, setBusy] = useState(false)
    // 助手只看價格：不能定價、改價、定版（只有管理員能做，API 也會擋）；載入前先當唯讀
    const readOnly = useIsAdmin() !== true
    const jump = useJumpToRow({ layoutKey: result, rowPrefix: 'sku-row-', inputId: 'panel-price' })

    useEffect(() => {
        let ignore = false
        loadSkus(code).then((r) => {
            if (!ignore) setResult(r)
        })
        return () => {
            ignore = true
        }
    }, [code])

    const fetchEmpty = async () => {
        setEmptyStatus('loading')
        const loaded = await loadEmptySkus(code)
        if (loaded === null) {
            setEmptyStatus('error')
            return null
        }
        setEmptyRows(loaded)
        setEmptyStatus('loaded')
        return loaded
    }

    const toggleEmpty = async () => {
        const next = !showEmpty
        setShowEmpty(next)
        if (next && emptyRows === null) await fetchEmpty()
    }

    const box = result?.box ?? null
    const boxCloseAt = box?.closeAt ?? null
    useEffect(() => {
        if (!boxCloseAt) return
        const ms = new Date(boxCloseAt).getTime() - Date.now()
        if (ms <= 0 || ms > 24 * 60 * 60 * 1000) return
        const timer = window.setTimeout(() => setPhaseNow(new Date()), ms + 500)
        return () => window.clearTimeout(timer)
    }, [boxCloseAt])
    const demandRows = result?.rows ?? []
    const isPublished = !!box?.allocatedAt
    const isLocked = !!box?.pricesLockedAt
    // 公布配卡後只算有配到卡（allocated > 0）且未定價的品項，與定版 API 規則一致
    const needsPrice = (r: SkuRow) => (isPublished ? r.allocated > 0 : r.demand > 0) && r.price === null
    const unpricedDemandRows = demandRows.filter(needsPrice).length

    const inputValue = (r: SkuRow) => drafts[r.skuId] ?? (r.price === null ? '' : String(r.price))
    // 定版後：已有價格的品項要用「改價」（填原因、自動退款）；還沒定價的品項沒有人付過錢，可以直接定價
    const priceLocked = (r: SkuRow) => isLocked && r.price !== null
    const dirty = Object.keys(drafts).length > 0
    const allLoadedRows = [...demandRows, ...(emptyRows ?? [])]
    const setDraft = (skuId: number, value: string) => {
        const origRow = allLoadedRows.find((r) => r.skuId === skuId)
        const orig = origRow?.price === null || origRow?.price === undefined ? '' : String(origRow.price)
        setDrafts((prev) => {
            if (value === orig) {
                if (!(skuId in prev)) return prev
                const next = { ...prev }
                delete next[skuId]
                return next
            }
            return { ...prev, [skuId]: value }
        })
    }

    useLeaveGuard(
        dirty && !readOnly,
        () => ({
            title: '尚未儲存價格',
            message: `還有 ${Object.keys(drafts).length} 個品項的價格修改尚未儲存，現在離開會遺失這些修改。確定離開？`,
            confirmText: '放棄並離開',
        })
    )

    // 無人訂購的品項也要搜得到 / 批量定價「全部品項」：還沒載入就先載入
    const ensureEmptyRows = async () => {
        if (emptyRows === null && box && box.emptyCount > 0) {
            return (await fetchEmpty()) ?? []
        }
        return emptyRows ?? []
    }

    // 批量定價：只填進草稿，不直接儲存；套用到無人訂購的品項時展開該區，讓結果看得到
    const applyBatch = (targets: SkuRow[], value: string) => {
        setDrafts((prev) => ({ ...prev, ...Object.fromEntries(targets.map((r) => [r.skuId, value])) }))
        if (targets.some((r) => r.demand === 0)) setShowEmpty(true)
    }

    // 從面板跳到某品項：無人訂購的先展開該區，畫面更新後再捲動
    const jumpToRow = (target: SkuRow) => {
        if (target.demand === 0) setShowEmpty(true)
        jump.jump(target.skuId)
    }

    // 重新載入品項（含已載入的無人訂購區），並讓依玩家的資料重設
    const reloadPrices = async () => {
        const [r, empty] = await Promise.all([loadSkus(code), emptyRows !== null ? loadEmptySkus(code) : null])
        setResult(r)
        if (emptyRows !== null) {
            if (empty === null) setEmptyStatus('error')
            else {
                setEmptyRows(empty)
                setEmptyStatus('loaded')
            }
        }
        setPlayersVersion((v) => v + 1)
    }

    // 呼叫後台 API；成功顯示訊息並重新載入
    const callApi = async (url: string, body: object, failLabel: string) => {
        setBusy(true)
        try {
            const res = await fetch(url, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(body),
            })
            const data = await res.json()
            if (!data.success) {
                await notify(`${failLabel}: ${data.error}`, { title: '操作失敗' })
                return false
            }
            // 定版 / 解除定版會改卡盒狀態、定版後改價會新增待退款：頁首紅點與卡盒狀態跟著更新
            notifyAdminNavChanged()
            if (data.message) await notify(data.message)
            await reloadPrices()
            return true
        } catch (e) {
            console.error(e)
            await notify(`${failLabel}，請確認網路狀態`, { title: '操作失敗' })
            return false
        } finally {
            setBusy(false)
        }
    }

    const handleLock = async (lock: boolean) => {
        // 還沒公布配卡就定版：退卡期限從今天算，群友可能還沒看到配卡結果就過期，要講清楚
        const early = lock && !!box && isEarlyLock(box)
        const deadline = formatReturnDeadline(returnDeadline(new Date())!)
        const msg = !lock
            ? '確定解除定版？\n解除後可以自由改價，但群友在重新定版前都不能結帳。'
            : early
              ? `還沒公布配卡，確定現在定版？\n退卡申請期限是定版當天，也就是 ${deadline}。群友可能還沒看到配卡結果就過了期限，建議公布配卡後再定版。`
              : `確定定版價格並開放結帳？\n定版後群友就能結帳，退卡申請期限是 ${deadline}。之後改價需要填原因，已結帳的群友若多付會記一筆退款。`
        // 還有剩卡沒定價：不擋定版，但群友在剩卡加購買不到，講清楚
        const leftoverNote =
            lock && box && box.unpricedLeftoverCount > 0
                ? `\n\n⚠️ 還有 ${box.unpricedLeftoverCount} 項庫存沒定價，群友在現貨加購會買不到；定版後可以直接補價格。`
                : ''
        const ok = await ask(msg + leftoverNote, {
            title: lock ? '定版價格並開放結帳' : '解除定版',
            confirmText: early ? '仍要定版' : lock ? '定版並開放結帳' : '解除定版',
            cancelText: lock ? '先不定版' : '維持定版',
            danger: early,
        })
        if (!ok) return
        await callApi(`/api/admin/boxes/${encodeURIComponent(code)}/price-lock`, { lock }, lock ? '定版失敗' : '解除定版失敗')
    }

    const handleReprice = async () => {
        if (!repricing) return
        const ok = await callApi(
            `/api/admin/boxes/${encodeURIComponent(code)}/reprice`,
            { skuId: repricing.skuId, price: Number(repricing.price), reason: repricing.reason, kind: repricing.kind },
            '改價失敗'
        )
        if (ok) setRepricing(null)
    }

    // 儲存時發現有人剛改過價格：只把那幾列換成最新價格、清掉自己在那幾列的輸入，其他輸入保留
    const applyPriceConflicts = (conflicts: { skuId: number; value: number | null }[]) => {
        const latest = new Map(conflicts.map((c) => [c.skuId, c.value]))
        const patch = (rows: SkuRow[]) => rows.map((r) => (latest.has(r.skuId) ? { ...r, price: latest.get(r.skuId) ?? null } : r))
        setResult((prev) => (prev ? { ...prev, rows: patch(prev.rows) } : prev))
        setEmptyRows((prev) => (prev ? patch(prev) : prev))
        setDrafts((prev) => Object.fromEntries(Object.entries(prev).filter(([id]) => !latest.has(Number(id)))))
    }

    const handleSave = async () => {
        // expected：載入時看到的價格；有人剛改過時伺服器整批不存、回傳那幾項的最新價格
        const loaded = new Map([...(result?.rows ?? []), ...(emptyRows ?? [])].map((r) => [r.skuId, r.price]))
        const items = Object.entries(drafts).map(([skuId, v]) => ({
            skuId: Number(skuId),
            price: v === '' ? null : Number(v),
            ...(loaded.has(Number(skuId)) ? { expected: loaded.get(Number(skuId)) ?? null } : {}),
        }))
        setSaving(true)
        try {
            const res = await fetch(`/api/admin/boxes/${encodeURIComponent(code)}/prices`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ items }),
            })
            const data = await res.json()
            if (res.status === 409 && Array.isArray(data.conflicts)) {
                applyPriceConflicts(data.conflicts)
                await notify(`${data.error}\n\n其他品項的輸入還在，確認後再按一次儲存。`, { title: '有人剛改過價格' })
                return
            }
            if (!data.success) {
                await notify('儲存失敗: ' + data.error, { title: '操作失敗' })
                return
            }
            // 只重新載入目前已載入的部分；玩家費用下次切過去時重新載入
            await reloadPrices()
            setDrafts({})
        } catch (e) {
            console.error(e)
            await notify('儲存請求失敗，請確認網路狀態', { title: '操作失敗' })
        } finally {
            setSaving(false)
        }
    }

    if (!result) return <div className="p-8 text-center text-gray-500">載入費用資料中...</div>

    if (result.error || !box) {
        return (
            <main className="min-h-screen bg-gray-100 text-gray-800">
                <AdminHeader title="💰 定價與費用" backHref={adminHome(code)} />
                <p className="p-8 text-center text-gray-500">{result.error || '找不到此卡盒'}</p>
            </main>
        )
    }

    const handleDiscard = async () => {
        if (
            await ask(`確定還原這 ${Object.keys(drafts).length} 個品項尚未儲存的價格修改？`, {
                title: '還原未儲存的修改',
                confirmText: '還原修改',
                cancelText: '繼續編輯',
                danger: true,
            })
        ) {
            setDrafts({})
        }
    }

    const visibleDemandRows = onlyUnpriced ? demandRows.filter((r) => needsPrice(r) || drafts[r.skuId] !== undefined) : demandRows

    const priceRow = (r: SkuRow) => (
        <PriceRow
            key={r.skuId}
            row={r}
            value={inputValue(r)}
            changed={drafts[r.skuId] !== undefined}
            locked={priceLocked(r)}
            readOnly={readOnly}
            published={isPublished}
            highlighted={jump.highlight === r.skuId}
            busy={busy || saving}
            repricing={repricing?.skuId === r.skuId ? repricing : null}
            onChange={(v) => setDraft(r.skuId, v)}
            onFocus={jump.keepInputVisible}
            onToggleReprice={() =>
                setRepricing(
                    repricing?.skuId === r.skuId ? null : { skuId: r.skuId, price: r.price === null ? '' : String(r.price), reason: '', kind: '' }
                )
            }
            onRepricingChange={setRepricing}
            onRepriceSubmit={handleReprice}
        />
    )

    return (
        <main className="min-h-screen bg-gray-100 pb-28 text-gray-800">
            <AdminHeader title="💰 定價與費用" backHref={adminHome(code)} />

            <div className="max-w-2xl mx-auto p-4 space-y-4">
                <div className="grid grid-cols-2 bg-white rounded-xl shadow-sm p-1 text-sm font-bold">
                    {(['price', 'player'] as const).map((t) => (
                        <button
                            key={t}
                            onClick={() => setTab(t)}
                            className={`py-2 rounded-lg ${tab === t ? 'bg-slate-800 text-white' : 'text-gray-500'}`}
                        >
                            {t === 'price' ? '定價' : '依玩家'}
                        </button>
                    ))}
                </div>

                {tab === 'price' && (
                    <>
                        <PriceLockBanner
                            lockedAt={box.pricesLockedAt}
                            checkedOutCount={box.checkedOutCount}
                            dirty={dirty}
                            unpricedDemandRows={unpricedDemandRows}
                            unpricedLeftovers={box.unpricedLeftoverCount}
                            lockDenial={priceLockDenial(box, phaseNow)}
                            unlockDenial={priceUnlockDenial(box)}
                            busy={busy || saving}
                            readOnly={readOnly}
                            onLock={handleLock}
                        />

                        {/* 搜尋與批量定價：固定在頁首下方，捲到哪裡都能用 */}
                        <PriceSearchPanel
                            box={box}
                            demandRows={demandRows}
                            emptyRows={emptyRows}
                            emptyStatus={emptyStatus}
                            barRef={jump.barRef}
                            top={jump.headerHeight}
                            inputValue={inputValue}
                            isChanged={(skuId) => drafts[skuId] !== undefined}
                            priceLocked={priceLocked}
                            readOnly={readOnly}
                            onDraft={setDraft}
                            ensureEmptyRows={ensureEmptyRows}
                            onJump={jumpToRow}
                            batch={
                                isLocked || readOnly ? null : (
                                    <BatchPriceForm
                                        rarities={box.rarities}
                                        demandRows={demandRows}
                                        emptyRows={emptyRows}
                                        inputValue={inputValue}
                                        onLoadEmpty={async () => {
                                            await fetchEmpty()
                                        }}
                                        onApply={applyBatch}
                                    />
                                )
                            }
                        />

                        {!isLocked && box.checkedOutCount > 0 && (
                            <div className="bg-blue-50 border border-blue-200 text-blue-800 text-xs p-3 rounded-lg">
                                已有 {box.checkedOutCount} 位玩家結帳，他們的金額已鎖定；改價只會影響尚未結帳的玩家。
                            </div>
                        )}
                        <div className="bg-white p-4 rounded-xl shadow-sm">
                            <div className="flex items-center justify-between gap-2">
                                <h2 className="font-bold text-sm text-slate-700">有人訂購的品項（{demandRows.length}）</h2>
                                {(unpricedDemandRows > 0 || onlyUnpriced) && (
                                    <button
                                        type="button"
                                        onClick={() => setOnlyUnpriced((v) => !v)}
                                        aria-pressed={onlyUnpriced}
                                        className={`text-xs px-2.5 py-1 rounded-full font-bold border ${
                                            onlyUnpriced
                                                ? 'bg-amber-600 text-white border-amber-600'
                                                : 'bg-amber-100 text-amber-800 border-amber-200'
                                        }`}
                                    >
                                        {onlyUnpriced ? `只看未定價 (${unpricedDemandRows}) ✕` : `${unpricedDemandRows} 個未定價`}
                                    </button>
                                )}
                            </div>
                            {demandRows.length === 0 ? (
                                <p className="text-xs text-gray-400 py-4 text-center">目前沒有人訂購。</p>
                            ) : visibleDemandRows.length === 0 ? (
                                <p className="text-xs text-gray-400 py-4 text-center">都定價完成了！</p>
                            ) : (
                                <div className="divide-y divide-gray-100">{visibleDemandRows.map(priceRow)}</div>
                            )}
                        </div>
                        {box.emptyCount > 0 && (
                            <div className="bg-white p-4 rounded-xl shadow-sm">
                                <button onClick={toggleEmpty} className="text-sm font-bold text-slate-500 w-full text-left">
                                    {showEmpty ? '▾' : '▸'} 無人訂購的品項（{box.emptyCount}）
                                </button>
                                {showEmpty &&
                                    (emptyStatus === 'error' ? (
                                        <div className="mt-2 flex items-center justify-between gap-2 text-xs text-red-700 bg-red-50 rounded-lg px-3 py-2">
                                            <span>無人訂購品項載入失敗</span>
                                            <button
                                                type="button"
                                                onClick={() => void fetchEmpty()}
                                                className="shrink-0 bg-white border border-red-300 px-2.5 py-1 rounded font-bold"
                                            >
                                                重試
                                            </button>
                                        </div>
                                    ) : emptyRows === null ? (
                                        <p className="text-xs text-gray-400 py-2">載入中...</p>
                                    ) : (
                                        <div className="divide-y divide-gray-100">{emptyRows.map(priceRow)}</div>
                                    ))}
                            </div>
                        )}
                    </>
                )}
                {/* 依玩家：切過來才載入；改價後換 key 重設 */}
                <PlayerBillsTab
                    key={playersVersion}
                    code={code}
                    active={tab === 'player'}
                    reminderBox={isLocked ? { boxCode: box.code, boxName: box.name } : null}
                    pricesLocked={isLocked}
                />
            </div>

            {dirty && !readOnly && (
                <div className="fixed bottom-0 inset-x-0 z-10 bg-white border-t shadow-lg px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] typing-hidden">
                    <div className="max-w-2xl mx-auto flex items-center justify-between gap-3">
                        <button
                            type="button"
                            onClick={handleDiscard}
                            disabled={saving}
                            className="border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 px-3 py-2 rounded-lg font-bold text-xs disabled:opacity-50"
                        >
                            ↺ 還原修改
                        </button>
                        <div className="flex items-center gap-2.5">
                            <span className="text-xs font-bold text-amber-700">改了 {Object.keys(drafts).length} 項</span>
                            <button
                                type="button"
                                onClick={handleSave}
                                disabled={saving}
                                className="bg-slate-800 hover:bg-slate-900 text-white px-5 py-2.5 rounded-lg font-bold text-sm disabled:opacity-50"
                            >
                                {saving ? '儲存中...' : '💾 儲存價格'}
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </main>
    )
}
