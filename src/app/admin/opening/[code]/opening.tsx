'use client'

import { useEffect, useState } from 'react'
import { cardNameMatches } from '@/lib/box/display-name'
import { ask, notify } from '@/app/_components/dialog'
import { useParams, useRouter } from 'next/navigation'
import AdminHeader, { adminHome } from '@/app/admin/_components/admin-header'
import { useLeaveGuard } from '@/app/admin/_components/use-leave-guard'
import { loadEmptySkus, loadSkus, type SkuResult, type SkuRow } from '@/app/admin/_components/sku-rows'
import { decreasedRows, LOST_HINT, reasonRows, isPrefilled, pendingPrefilled, pulledOf, pulledValue, type PrefillDrafts, type PulledDrafts, hasInvalidPulled } from './opening-rules'
import { useAppendMode } from './use-append-mode'
import AppendPanel from './append-panel'
import StatusNotices from './status-notices'
import SkuLine from './sku-line'
import EmptyBatchFill, { useEmptyBatchState } from './empty-batch-fill'
import BottomBar from './bottom-bar'

// 開盒配卡頁（給老闆在開盒現場用手機看）
// 1. 開盒對照：依卡號 → 稀有度列出有人訂購的品項與需求張數，邊開邊喊
// 2. 填開出張數：全部開完分類後，在每一行填實際開出張數
// 3. 公布配卡：依號碼牌順序自動分配，玩家在卡盒頁看到自己配到 / 沒配到哪些卡
// 只載入有人訂購的品項；無人訂購的品項展開才載入，也可以填開出張數（開出的全部算剩卡）
// 公布後調低開出張數必須填寫原因，受影響的群友（這張卡有沒配到的）在「我的訂單」看得到
// 公布後給管理員分卡用的「分卡清單」是獨立頁面（/admin/orders/[code]）
// 準備中（沒有公開給群友）的卡盒：不開團、只上露天，只填開出張數，不能公布配卡（公布會讓卡盒出現在大廳），
// 填好後到「露天批量上架」導出，數量 = 開出張數
// 加速（一鍵預填，之後逐項改不符合的）：
// - 有人訂購的：「未填的帶入需求張數」（預填等於剛好夠分、沒有剩卡，開出比較多要賣的記得補上實際張數）
// - 無人訂購的（含不開團的卡盒）：「依稀有度批次填」選稀有度與張數一次填入
// - 預填的列標黃色、寫「預填」，手動改過或按「✓ 正確」後才消失；標記存在資料庫（card_skus.pulled_qty_prefilled），
//   換裝置、換管理員都看得到；公布配卡前、露天導出前還有沒確認的會提醒；「全部確認為正確」一次清掉標記（張數不變）
// 追加開盒（同一個卡盒再開盒）：見 use-append-mode
// 公布配卡後直接調高張數儲存也一樣：增加的卡先補給排隊的群友（/api/admin/boxes/[code]/allocation PUT）
//
// 純邏輯在 opening-rules（有單元測試）；畫面區塊拆在同資料夾：
// status-notices、append-panel、sku-line（每一行）、empty-batch-fill、bottom-bar

export default function Opening() {
    const { code } = useParams<{ code: string }>()
    const router = useRouter()
    const [result, setResult] = useState<SkuResult | null>(null)
    const [drafts, setDrafts] = useState<PulledDrafts>({})
    const [saving, setSaving] = useState(false)
    const [emptyRows, setEmptyRows] = useState<SkuRow[] | null>(null)
    const [showEmpty, setShowEmpty] = useState(false)
    // 公布後調低開出張數時的原因（透過獨立彈窗輸入，不受 typing-hidden 影響）
    const [reason, setReason] = useState('')
    const [reasonDialog, setReasonDialog] = useState<null | 'save' | 'publish'>(null)
    // 預填標記的草稿（有改張數的品項一定有一筆）：true = 一鍵預填、還沒確認
    const [prefillDrafts, setPrefillDrafts] = useState<PrefillDrafts>({})
    // 搜尋與篩選（開盒現場快速找卡）
    const [keyword, setKeyword] = useState('')
    const [statusFilter, setStatusFilter] = useState<'all' | 'unfilled' | 'prefilled' | 'short'>('all')
    const [rarityFilter, setRarityFilter] = useState('')
    // 跨截單點自動刷新，讓「公布配卡」無需重整即解鎖
    const [phaseNow, setPhaseNow] = useState<Date | undefined>(undefined)
    const emptyBatch = useEmptyBatchState()

    const apply = (r: SkuResult) => {
        setResult(r)
        setDrafts({})
        setPrefillDrafts({})
        setReason('')
        // 無人訂購的清單也可能變動（剛填了張數、或有人買了剩卡），清掉後由下方 effect 重新載入
        setEmptyRows(null)
    }
    const reload = async () => apply(await loadSkus(code))
    // 儲存時發現有人剛改過：只把那幾列換成最新張數、清掉自己在那幾列的輸入，其他輸入保留
    const applyConflicts = (conflicts: { skuId: number; pulledQty: number | null; prefilled: boolean }[]) => {
        const latest = new Map(conflicts.map((c) => [c.skuId, c]))
        const update = (r: SkuRow) => {
            const c = latest.get(r.skuId)
            return c ? { ...r, pulledQty: c.pulledQty, prefilled: c.prefilled } : r
        }
        setResult((prev) => (prev ? { ...prev, rows: prev.rows.map(update) } : prev))
        setEmptyRows((prev) => (prev ? prev.map(update) : prev))
        const drop = <T,>(prev: Record<number, T>) => Object.fromEntries(Object.entries(prev).filter(([id]) => !latest.has(Number(id)))) as Record<number, T>
        setDrafts(drop)
        setPrefillDrafts(drop)
    }

    const box = result?.box ?? null
    const isPublished = !!box?.allocatedAt
    const dirty = Object.keys(drafts).length > 0

    const append = useAppendMode({
        code,
        isPublished,
        rows: [...(result?.rows ?? []), ...(emptyRows ?? [])], // 確認明細用
        dirty,
        setSaving,
        onEnter: () => setShowEmpty(true), // 無人訂購的品項也要能追加
        onSaved: reload,
    })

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
            // 準備中的卡盒沒有人訂購，品項都在「無人訂購」，直接展開
            if (r.box?.status === 'DRAFT') setShowEmpty(true)
        })
        return () => {
            ignore = true
        }
    }, [code])

    // 有沒儲存的開出張數（或追加張數）時，離開頁面前先確認（含連結切換、切換型錄與關分頁）
    const hasDrafts = dirty || append.hasDrafts
    useLeaveGuard(
        hasDrafts,
        () => ({
            title: '尚未儲存開出張數',
            message: '還有沒儲存的開出張數，現在離開會遺失這些修改。確定離開？',
            confirmText: '放棄並離開',
        })
    )

    const closeAt = box?.closeAt
    useEffect(() => {
        if (!closeAt) return
        const ms = new Date(closeAt).getTime() - Date.now()
        if (ms <= 0 || ms > 24 * 60 * 60 * 1000) return
        const timer = window.setTimeout(() => setPhaseNow(new Date()), ms + 500)
        return () => window.clearTimeout(timer)
    }, [closeAt])

    const demandRows = result?.rows ?? []
    const totalDemand = demandRows.reduce((sum, r) => sum + r.demand, 0)
    const isClosed = box?.closeAt ? (phaseNow ?? new Date()) > new Date(box.closeAt) : false
    const isDraft = box?.status === 'DRAFT'
    const isArchived = box?.status === 'ARCHIVED'
    const checkedOutCount = box?.checkedOutCount ?? 0

    const inputValue = (r: SkuRow) => pulledValue(r, drafts)
    const setPulled = (r: SkuRow, value: string) => {
        const orig = r.pulledQty === null ? '' : String(r.pulledQty)
        if (value === orig && !r.prefilled) {
            setDrafts((prev) => {
                if (!(r.skuId in prev)) return prev
                const next = { ...prev }
                delete next[r.skuId]
                return next
            })
            setPrefillDrafts((prev) => {
                if (!(r.skuId in prev)) return prev
                const next = { ...prev }
                delete next[r.skuId]
                return next
            })
            return
        }
        setDrafts((prev) => ({ ...prev, [r.skuId]: value }))
        // 手動改過就算確認了
        setPrefillDrafts((prev) => ({ ...prev, [r.skuId]: false }))
    }
    // 確認張數正確：張數不變、取消預填標記（要儲存）
    const confirmPrefill = (r: SkuRow) => {
        setDrafts((prev) => ({ ...prev, [r.skuId]: inputValue(r) }))
        setPrefillDrafts((prev) => ({ ...prev, [r.skuId]: false }))
    }
    // 一鍵預填：填進輸入框並標成預填（要儲存）
    const prefillRows = (rows: SkuRow[], qtyOf: (r: SkuRow) => number) => {
        if (rows.length === 0) return
        setDrafts((prev) => ({ ...prev, ...Object.fromEntries(rows.map((r) => [r.skuId, String(qtyOf(r))])) }))
        setPrefillDrafts((prev) => ({ ...prev, ...Object.fromEntries(rows.map((r) => [r.skuId, true])) }))
    }
    // 有人訂購、還沒填開出張數的品項 → 填成需求張數（只填進輸入框，按「儲存張數」才生效）
    const unfilledDemand = demandRows.filter((r) => inputValue(r) === '')

    // 還沒確認的預填（有人訂購的影響配卡；無人訂購的影響剩卡與露天張數）
    const pendingPrefill = pendingPrefilled(demandRows, drafts, prefillDrafts)
    const pendingEmptyPrefill = pendingPrefilled(emptyRows ?? [], drafts, prefillDrafts)
    // 無人訂購區塊收合、沒載入時，用伺服器算的數量（公布前提醒才不會漏掉）
    const pendingEmptyCount = emptyRows !== null ? pendingEmptyPrefill.length : (box?.prefilledEmptyCount ?? 0)
    const pendingAll = pendingPrefill.length + pendingEmptyCount
    const filledCount = demandRows.filter((r) => pulledOf(r, drafts) !== null).length
    // 公布後調低（含清空）開出張數、而且有群友在排隊的品項：必須填寫原因，他們在「我的訂單」看得到（沒人排隊的不用填）
    const lowered = decreasedRows([...demandRows, ...(emptyRows ?? [])], drafts, isPublished)
    const decreased = reasonRows(lowered)
    const needReason = decreased.length > 0

    const save = async (reasonText?: string) => {
        // expected：載入時看到的張數；有人剛改過時伺服器整批不存、回傳那幾項的最新張數（不會無聲蓋掉對方）
        const loaded = new Map([...demandRows, ...(emptyRows ?? [])].map((r) => [r.skuId, r]))
        const items = Object.entries(drafts).map(([skuId, v]) => {
            const row = loaded.get(Number(skuId))
            return {
                skuId: Number(skuId),
                pulledQty: v === '' ? null : Number(v),
                prefilled: prefillDrafts[Number(skuId)] ?? false,
                ...(row ? { expected: row.pulledQty } : {}),
            }
        })
        if (items.length === 0) return true
        const res = await fetch(`/api/admin/boxes/${encodeURIComponent(code)}/allocation`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ items, reason: needReason ? (reasonText ?? reason).trim() : undefined }),
        })
        const data = await res.json()
        if (!data.success) {
            if (Array.isArray(data.conflicts) && data.conflicts.length > 0) {
                applyConflicts(data.conflicts)
                await notify(`${data.error}\n\n這幾列已換成最新的張數，你在這幾列的輸入已清掉；其他沒衝突的輸入還在，確認後再按一次「儲存張數」。`, {
                    title: '有人剛改過張數',
                })
                return false
            }
            // 調低後目前剩餘會小於 0（卡已在露天或群內現貨賣出）：整批沒存，可以到露天・庫存查看
            if (typeof data.error === 'string' && data.error.startsWith('以下品項不能調低')) {
                const go = await ask(`${data.error.replaceAll('。', '。\n')}\n\n這次的張數都沒有存，輸入還在。`, {
                    title: '開出張數不能調低',
                    confirmText: '到庫存與露天',
                    cancelText: '先不用',
                })
                if (go) router.push(`/admin/ruten/${encodeURIComponent(code)}`)
                return false
            }
            await notify('儲存失敗: ' + data.error)
            return false
        }
        // 公布後調高張數：增加的卡先補給了排隊的群友
        if (data.promoted > 0) await notify(data.message)
        return true
    }

    // 全部確認為正確：張數不變，只清掉預填標記
    const confirmAllPrefilled = async () => {
        if (dirty) {
            await notify('還有沒儲存的開出張數，請先「儲存張數」。')
            return
        }
        if (!(await ask(`確定把 ${pendingAll} 項預填的開出張數全部確認為正確？\n張數不會改變，只是清掉黃色「預填」標記。適合張數其實早就核對過的情況。`))) return
        setSaving(true)
        try {
            const res = await fetch(`/api/admin/boxes/${encodeURIComponent(code)}/prefill-confirm`, { method: 'POST' })
            const data = await res.json()
            await notify(data.success ? data.message : '確認失敗: ' + data.error)
            await reload()
        } catch (e) {
            console.error(e)
            await notify('請求失敗，請確認網路狀態')
        } finally {
            setSaving(false)
        }
    }

    const executeSave = async (reasonText?: string) => {
        setSaving(true)
        try {
            if (await save(reasonText)) await reload()
        } catch (e) {
            console.error(e)
            await notify('儲存請求失敗，請確認網路狀態')
        } finally {
            setSaving(false)
        }
    }

    const handleSave = async () => {
        if (needReason) {
            setReasonDialog('save')
            return
        }
        await executeSave()
    }

    const executePublish = async (reasonText?: string) => {
        const prefillWarn =
            (pendingPrefill.length > 0
                ? `⚠️ 還有 ${pendingPrefill.length} 項有人訂購的開出張數是預填的、沒有確認過（黃色）：\n` +
                  pendingPrefill
                      .slice(0, 10)
                      .map((r) => `${r.cardNumber} ${r.rarity} × ${pulledOf(r, drafts)}`)
                      .join('\n') +
                  (pendingPrefill.length > 10 ? '\n…' : '') +
                  '\n確定實際開出這麼多？\n\n'
                : '') +
            (pendingEmptyCount > 0 ? `⚠️ 無人訂購的還有 ${pendingEmptyCount} 項是預填的，庫存張數可能不對。\n\n` : '')
        const msg =
            prefillWarn +
            (isPublished
                ? '已經公布過配卡結果，確定要依目前的開出張數重新計算並公布？群友看到的結果會跟著改變。\n\n分卡分組連結會失效，需要重新產生。'
                : demandRows.length === 0
                  ? // 截單後沒人訂：公布後開出的卡全部算庫存，定版後可開群內現貨、導出露天；不公布的話卡盒會一直停在配卡中
                    '這盒目前沒有人訂購。確定公布？\n\n公布後開出的卡全部算庫存，定版後可在「庫存與露天」開群內現貨、導出露天（沒填開出張數的品項不算庫存）。'
                  : '公布後，群友會立刻在卡盒頁和「我的訂單」看到自己配到哪些卡。')
        if (
            !(await ask(msg, {
                title: isPublished ? '重新公布配卡結果？' : '公布配卡結果給群友？',
                confirmText: isPublished ? '重新公布配卡' : '公布給群友',
                cancelText: isPublished ? '先不重新公布' : '先再檢查',
                danger: isPublished,
            }))
        )
            return
        setSaving(true)
        try {
            if (!(await save(reasonText))) return
            const res = await fetch(`/api/admin/boxes/${encodeURIComponent(code)}/allocation`, { method: 'POST' })
            const data = await res.json()
            await notify(data.success ? data.message : '公布失敗: ' + data.error)
            await reload()
        } catch (e) {
            console.error(e)
            await notify('公布請求失敗，請確認網路狀態')
        } finally {
            setSaving(false)
        }
    }

    const handlePublish = async () => {
        if (isPublished && checkedOutCount > 0) return
        if (needReason) {
            setReasonDialog('publish')
            return
        }
        await executePublish()
    }

    const confirmReasonDialog = async () => {
        const text = reason.trim()
        if (!text) return
        const mode = reasonDialog
        setReasonDialog(null)
        if (mode === 'save') await executeSave(text)
        else if (mode === 'publish') await executePublish(text)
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

    const kw = keyword.trim().toLowerCase()
    const hasFilter = kw !== '' || statusFilter !== 'all' || rarityFilter !== ''
    const matchesFilter = (r: SkuRow, variant: 'demand' | 'empty') => {
        if (kw && !r.cardNumber.toLowerCase().includes(kw) && !cardNameMatches(r, kw)) return false
        if (rarityFilter && r.rarity !== rarityFilter) return false
        if (statusFilter === 'unfilled') return inputValue(r) === ''
        if (statusFilter === 'prefilled') return isPrefilled(r, prefillDrafts) && pulledOf(r, drafts) !== null
        if (statusFilter === 'short') {
            if (variant !== 'demand') return false
            const p = pulledOf(r, drafts)
            return p !== null && p < r.demand
        }
        return true
    }
    const filteredDemand = demandRows.filter((r) => matchesFilter(r, 'demand'))
    const filteredEmpty = (emptyRows ?? []).filter((r) => matchesFilter(r, 'empty'))
    const shortDemandCount = demandRows.filter((r) => {
        const p = pulledOf(r, drafts)
        return p !== null && p < r.demand
    }).length

    const line = (r: SkuRow, variant: 'demand' | 'empty') => (
        <SkuLine
            key={r.skuId}
            row={r}
            variant={variant}
            appendMode={append.active}
            pulledValue={inputValue(r)}
            pulled={pulledOf(r, drafts)}
            prefilled={isPrefilled(r, prefillDrafts)}
            add={append.addOf(r.skuId)}
            addValue={append.addDrafts[r.skuId] ?? ''}
            readOnly={isArchived}
            onPulledChange={(v) => setPulled(r, v)}
            onConfirmPrefill={() => confirmPrefill(r)}
            onAddChange={(v) => append.setAdd(r.skuId, v)}
        />
    )

    return (
        <main className={`min-h-screen bg-gray-100 text-gray-800 ${isArchived ? 'pb-10' : 'pb-28'}`}>
            <AdminHeader
                title="🎴 開盒配卡"
                subtitle={`有人訂購 ${demandRows.length} 項・共 ${totalDemand} 張・已填 ${filledCount}/${demandRows.length}`}
                backHref={adminHome(code)}
            />

            <div className="max-w-md mx-auto p-3 space-y-4">
                <StatusNotices
                    code={box.code}
                    closeAt={box.closeAt}
                    allocatedAt={box.allocatedAt}
                    isDraft={isDraft}
                    isClosed={isClosed}
                    isArchived={isArchived}
                    checkedOutCount={checkedOutCount}
                />

                {/* 追加開盒：同一個卡盒再開盒，只填新開出的張數 */}
                {!isArchived &&
                    (append.active ? (
                        <AppendPanel
                            append={append}
                            rarities={box.rarities}
                            targets={[...demandRows, ...(emptyRows ?? [])].filter((r) => append.rarities.includes(r.rarity))}
                            rowsLoaded={emptyRows !== null}
                            isPublished={isPublished}
                        />
                    ) : (
                        !isDraft &&
                        filledCount + (box.emptyCount > 0 ? 1 : 0) > 0 && (
                            <button
                                onClick={append.enter}
                                disabled={saving}
                                className="w-full bg-white border border-sky-300 text-sky-800 py-2 rounded-xl font-bold text-sm disabled:opacity-40"
                            >
                                📦 追加開盒（同一品項再開盒，只填新開出的張數）
                            </button>
                        )
                    ))}

                {/* 預填沒確認：一次全部確認（張數不變） */}
                {!isArchived && !append.active && pendingAll > 0 && (
                    <div className="flex items-center gap-2 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2 text-xs text-amber-900">
                        <span className="flex-1 min-w-0">
                            還有 {pendingAll} 項開出張數是預填、沒確認（黃色）：有人訂購 {pendingPrefill.length}、無人訂購 {pendingEmptyCount}
                        </span>
                        <button
                            onClick={confirmAllPrefilled}
                            disabled={saving}
                            className="shrink-0 bg-white border border-amber-300 px-2 py-1 rounded font-bold disabled:opacity-40"
                        >
                            ✓ 全部確認為正確
                        </button>
                    </div>
                )}

                {/* 加速：未填的先帶入需求張數，再逐項改不符合的（公布配卡後且沒有未填項時收起不佔首屏） */}
                {!isArchived && !append.active && !isDraft && demandRows.length > 0 && (!isPublished || unfilledDemand.length > 0) && (
                    <div className="bg-white rounded-xl shadow-sm p-3 space-y-2">
                        <button
                            onClick={() => prefillRows(unfilledDemand, (r) => r.demand)}
                            disabled={saving || unfilledDemand.length === 0}
                            className="w-full bg-amber-500 text-white py-2 rounded-lg font-bold text-sm disabled:opacity-40"
                        >
                            {unfilledDemand.length > 0 ? `⚡ 未填的 ${unfilledDemand.length} 項帶入需求張數` : '⚡ 有人訂購的都填好了'}
                        </button>
                        <p className="text-[11px] text-gray-500">
                            先填成需求張數（黃色＝預填），再改開出不一樣的：<strong className="text-red-600">開出比較少的一定要改</strong>，
                            否則會分出不存在的卡；開出比較多、要拿去賣的，記得補上實際張數。張數正確就按「✓」確認。
                        </p>
                        {pendingPrefill.length > 0 && <p className="text-[11px] font-bold text-amber-800">還有 {pendingPrefill.length} 項預填沒確認</p>}
                    </div>
                )}

                {/* 搜尋與篩選（開盒現場快速找卡） */}
                {(demandRows.length > 0 || box.emptyCount > 0) && (
                    <div className="bg-white rounded-xl shadow-sm p-3 space-y-2">
                        <div className="flex items-center gap-1.5">
                            <input
                                value={keyword}
                                onChange={(e) => setKeyword(e.target.value)}
                                placeholder="搜尋卡號後幾碼或卡名"
                                aria-label="搜尋卡號或卡名"
                                className="flex-1 min-w-0 text-sm border rounded-lg px-3 py-1.5 bg-gray-50"
                            />
                            {hasFilter && (
                                <button
                                    type="button"
                                    onClick={() => {
                                        setKeyword('')
                                        setStatusFilter('all')
                                        setRarityFilter('')
                                    }}
                                    className="shrink-0 text-xs px-2.5 py-1.5 rounded-lg border border-slate-300 text-slate-600"
                                >
                                    清除
                                </button>
                            )}
                        </div>
                        <div className="flex flex-wrap gap-1.5 text-xs">
                            {(
                                [
                                    ['all', '全部'],
                                    ['unfilled', `未填 (${unfilledDemand.length})`],
                                    ['prefilled', `有人訂購的預填 (${pendingPrefill.length})`],
                                    ['short', `缺卡 (${shortDemandCount})`],
                                ] as const
                            ).map(([id, label]) => (
                                <button
                                    key={id}
                                    type="button"
                                    onClick={() => setStatusFilter(id)}
                                    className={`px-2.5 py-1 rounded-full font-bold border ${
                                        statusFilter === id
                                            ? 'bg-slate-800 text-white border-slate-800'
                                            : 'bg-white text-slate-600 border-slate-200'
                                    }`}
                                >
                                    {label}
                                </button>
                            ))}
                        </div>
                        {box.rarities.length > 1 && (
                            <div className="flex gap-1.5 overflow-x-auto pb-0.5 text-xs">
                                <button
                                    type="button"
                                    onClick={() => setRarityFilter('')}
                                    className={`shrink-0 px-2.5 py-1 rounded-full border ${
                                        rarityFilter === ''
                                            ? 'bg-indigo-600 text-white border-indigo-600 font-bold'
                                            : 'bg-white text-slate-600 border-slate-200'
                                    }`}
                                >
                                    全部稀有度
                                </button>
                                {box.rarities.map((rar) => (
                                    <button
                                        key={rar}
                                        type="button"
                                        onClick={() => setRarityFilter(rar === rarityFilter ? '' : rar)}
                                        className={`shrink-0 px-2.5 py-1 rounded-full border ${
                                            rarityFilter === rar
                                                ? 'bg-indigo-600 text-white border-indigo-600 font-bold'
                                                : 'bg-white text-slate-600 border-slate-200'
                                        }`}
                                    >
                                        {rar}
                                    </button>
                                ))}
                            </div>
                        )}
                    </div>
                )}

                {/* 開盒對照 + 開出張數 */}
                <section className="bg-white rounded-xl shadow-sm divide-y">
                    <div className="grid grid-cols-[1fr_auto_auto] gap-2 px-3 py-2 text-[11px] text-gray-400 font-bold">
                        <span>
                            卡號 / 卡名
                            {hasFilter && demandRows.length > 0 && (
                                <span className="ml-1 font-normal">（{filteredDemand.length}/{demandRows.length}）</span>
                            )}
                        </span>
                        <span className="w-10 text-center">需求</span>
                        <span className={`${isArchived ? 'w-16' : 'w-32'} text-center`}>{append.active ? '追加' : '開出'}</span>
                    </div>
                    {demandRows.length === 0 ? (
                        <p className="text-sm text-gray-400 text-center py-6">
                            {isDraft ? '準備中的卡盒沒有訂購，請在下方「無人訂購」填開出張數。' : '此卡盒目前沒有任何訂購。'}
                        </p>
                    ) : filteredDemand.length === 0 ? (
                        <p className="text-xs text-gray-400 text-center py-6">找不到符合篩選條件的有人訂購品項。</p>
                    ) : (
                        filteredDemand.map((r) => line(r, 'demand'))
                    )}
                </section>

                {/* 無人訂購：展開才載入；公布配卡後開出的張數全部算庫存（定版後可開群內現貨、導出露天） */}
                {box.emptyCount > 0 && (
                    <section className="bg-white rounded-xl shadow-sm">
                        <button onClick={() => setShowEmpty((v) => !v)} className="w-full flex justify-between px-3 py-3 text-sm text-gray-500">
                            <span>
                                無人訂購（{hasFilter && emptyRows !== null ? `${filteredEmpty.length}/${box.emptyCount}` : box.emptyCount} 項）
                            </span>
                            <span>{showEmpty ? '收合 ▲' : '展開 ▼'}</span>
                        </button>
                        {showEmpty && (
                            <div className="divide-y border-t">
                                <p className="px-3 py-2 text-[11px] text-gray-400">
                                    {isDraft
                                        ? '這盒還沒公布配卡，開出的卡不算庫存；只想上露天請到「露天・庫存」補貨。'
                                        : '有開出的話填上張數，公布配卡後全部算庫存，定版後可在「露天・庫存」開群內現貨、導出露天。'}
                                </p>
                                {!isArchived && !append.active && emptyRows !== null && (
                                    <EmptyBatchFill
                                        state={emptyBatch}
                                        rows={emptyRows}
                                        inputValue={inputValue}
                                        pendingCount={pendingEmptyPrefill.length}
                                        onApply={(targets, qty) => prefillRows(targets, () => qty)}
                                    />
                                )}
                                {emptyRows === null ? (
                                    <p className="px-3 py-2 text-xs text-gray-400">載入中...</p>
                                ) : filteredEmpty.length === 0 ? (
                                    <p className="px-3 py-4 text-xs text-gray-400 text-center">找不到符合篩選條件的無人訂購品項。</p>
                                ) : (
                                    filteredEmpty.map((r) => line(r, 'empty'))
                                )}
                            </div>
                        )}
                    </section>
                )}
            </div>

            <BottomBar
                append={append}
                decreasedCount={decreased.length}
                loweredCount={lowered.length}
                saving={saving}
                dirty={dirty}
                dirtyCount={Object.keys(drafts).length}
                invalid={hasInvalidPulled(drafts)}
                isDraft={isDraft}
                isPublished={isPublished}
                isArchived={isArchived}
                checkedOutCount={checkedOutCount}
                canPublish={isClosed}
                onSave={handleSave}
                onPublish={handlePublish}
            />

            {reasonDialog && (
                <div
                    role="dialog"
                    aria-modal="true"
                    aria-label="填寫調低開出張數的原因"
                    className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
                    onKeyDown={(e) => {
                        if (e.key === 'Escape') setReasonDialog(null)
                    }}
                >
                    <div className="w-full max-w-md rounded-xl bg-white p-4 shadow-xl space-y-3">
                        <h2 className="font-bold text-base text-slate-900">填寫調低開出張數的原因</h2>
                        <p className="text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 leading-relaxed">
                            這些卡還有群友在排隊（沒配到），他們會在「我的訂單」看到原因。
                            <br />
                            調低項目：
                            {decreased
                                .slice(0, 5)
                                .map((r) => `${r.cardNumber} ${r.rarity}`)
                                .join('、')}
                            {decreased.length > 5 ? `…等共 ${decreased.length} 項` : ''}
                        </p>
                        <p className="text-xs text-slate-600 leading-relaxed">{LOST_HINT}</p>
                        <input
                            value={reason}
                            onChange={(e) => setReason(e.target.value)}
                            maxLength={200}
                            autoFocus
                            enterKeyHint="done"
                            onKeyDown={(e) => {
                                // Enter 送出（輸入法選字中的 Enter 不算）
                                if (e.key === 'Enter' && !e.nativeEvent.isComposing && reason.trim()) confirmReasonDialog()
                            }}
                            placeholder="例：開出張數填錯更正"
                            className="w-full text-sm border rounded-lg px-3 py-2 bg-gray-50"
                        />
                        <div className="flex justify-end gap-2 pt-1">
                            <button
                                type="button"
                                onClick={() => setReasonDialog(null)}
                                className="px-4 py-2 rounded-lg text-sm font-bold bg-slate-200 text-slate-800"
                            >
                                取消
                            </button>
                            <button
                                type="button"
                                disabled={!reason.trim()}
                                onClick={confirmReasonDialog}
                                className="px-4 py-2 rounded-lg text-sm font-bold bg-emerald-600 text-white disabled:opacity-40"
                            >
                                {reasonDialog === 'publish' ? '確認並公布' : '確認並儲存'}
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </main>
    )
}
