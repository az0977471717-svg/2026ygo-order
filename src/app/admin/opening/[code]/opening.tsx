'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useParams, useRouter } from 'next/navigation'
import AdminHeader, { adminHome } from '../../admin-header'
import { loadEmptySkus, loadSkus, type SkuResult, type SkuRow } from '../../sku-rows'
import { sortRarities } from '@/lib/rarity'

// 開盒配卡頁（給老闆在開盒現場用手機看）
// 1. 開盒對照：依卡號 → 稀有度列出有人訂購的品項與需求張數，邊開邊喊
// 2. 填開出張數：全部開完分類後，在每一行填實際開出張數
// 3. 公布配卡：依號碼牌順序自動分配，玩家在卡盒頁看到自己配到 / 沒配到哪些卡
// 只載入有人訂購的品項；無人訂購的品項展開才載入，也可以填開出張數（開出的全部算剩卡）
// 公布後調低開出張數必須填寫原因，玩家在「我的訂單」看得到
// 公布後給管理員分卡用的「分卡清單」是獨立頁面（/admin/orders/[code]）
// 準備中（沒有公開給群友）的卡盒：不開團、只上露天，只填開出張數，不能公布配卡（公布會讓卡盒出現在大廳），
// 填好後到「露天批量上架」導出，數量 = 開出張數
// 加速（一鍵預填，之後逐項改不符合的）：
// - 有人訂購的：「未填的帶入需求張數」（預填等於剛好夠分、沒有剩卡，開出比較多要賣的記得補上實際張數）
// - 無人訂購的（含不開團的卡盒）：「依稀有度批次填」選稀有度與張數一次填入
// - 預填的列標黃色、寫「預填」，手動改過或按「✓ 正確」後才消失；標記存在資料庫（card_skus.pulled_qty_prefilled），
//   換裝置、換管理員都看得到；公布配卡前、露天導出前還有沒確認的會提醒；「全部確認為正確」一次清掉標記（張數不變）
// 追加開盒（同一個卡盒再開一盒）：「📦 追加開盒」只填這次新開出幾張（+N），伺服器加到原本的張數，原本的紀錄不動；
//   可依稀有度批次追加；已公布配卡時存檔前選「先補給排隊的群友」或「全部變剩卡」（/api/admin/boxes/[code]/pulled-add）

export default function Opening() {
    const { code } = useParams<{ code: string }>()
    const router = useRouter()
    const [result, setResult] = useState<SkuResult | null>(null)
    const [drafts, setDrafts] = useState<Record<number, string>>({})
    const [saving, setSaving] = useState(false)
    const [emptyRows, setEmptyRows] = useState<SkuRow[] | null>(null)
    const [showEmpty, setShowEmpty] = useState(false)

    // 公布後調低開出張數時的原因（必填）
    const [reason, setReason] = useState('')
    // 預填標記的草稿（有改張數的品項一定有一筆）：true = 一鍵預填、還沒確認
    const [prefillDrafts, setPrefillDrafts] = useState<Record<number, boolean>>({})
    // 依稀有度批次填（無人訂購）
    const [batchRarities, setBatchRarities] = useState<string[]>([])
    const [batchQty, setBatchQty] = useState('')
    const [batchOnlyEmpty, setBatchOnlyEmpty] = useState(true)
    // 追加開盒
    const [appendMode, setAppendMode] = useState(false)
    const [addDrafts, setAddDrafts] = useState<Record<number, string>>({})
    const [appendRarities, setAppendRarities] = useState<string[]>([])
    const [appendBatchQty, setAppendBatchQty] = useState('')
    const [appendChoiceOpen, setAppendChoiceOpen] = useState(false)

    const apply = (r: SkuResult) => {
        setResult(r)
        setDrafts({})
        setPrefillDrafts({})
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
            // 準備中的卡盒沒有人訂購，品項都在「無人訂購」，直接展開
            if (r.box?.status === 'DRAFT') setShowEmpty(true)
        })
        return () => {
            ignore = true
        }
    }, [code])

    const toggleEmpty = () => setShowEmpty((v) => !v)

    // 有沒儲存的開出張數（或追加張數）時，重新整理或關閉分頁前由瀏覽器提醒
    const hasDrafts = Object.keys(drafts).length > 0 || Object.keys(addDrafts).length > 0
    useEffect(() => {
        if (!hasDrafts) return
        const warn = (e: BeforeUnloadEvent) => e.preventDefault()
        window.addEventListener('beforeunload', warn)
        return () => window.removeEventListener('beforeunload', warn)
    }, [hasDrafts])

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
    const isPrefilled = (r: SkuRow) => prefillDrafts[r.skuId] ?? r.prefilled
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
    const pulledInput = (r: SkuRow, short = false) => (
        <input
            type="number"
            inputMode="numeric"
            min={0}
            value={inputValue(r)}
            onChange={(e) => {
                setDrafts((prev) => ({ ...prev, [r.skuId]: e.target.value }))
                // 手動改過就算確認了
                setPrefillDrafts((prev) => ({ ...prev, [r.skuId]: false }))
            }}
            aria-label={`${r.cardNumber} ${r.rarity} 開出張數`}
            className={`w-16 h-11 text-center text-lg font-bold border rounded-lg ${
                short ? 'border-red-300 bg-red-50' : isPrefilled(r) ? 'border-amber-300 bg-amber-50' : 'bg-gray-50'
            }`}
        />
    )
    // 有人訂購、還沒填開出張數的品項 → 填成需求張數（只填進輸入框，按「儲存張數」才生效）
    const unfilledDemand = demandRows.filter((r) => inputValue(r) === '')
    const prefillDemand = () => prefillRows(unfilledDemand, (r) => r.demand)
    // 依稀有度批次填（無人訂購的品項）
    const emptyRarities = sortRarities([...new Set((emptyRows ?? []).map((r) => r.rarity))], (r) => r)
    const batchTargets = (emptyRows ?? []).filter((r) => batchRarities.includes(r.rarity) && (!batchOnlyEmpty || inputValue(r) === ''))
    const batchQtyNum = Number(batchQty)
    const batchQtyValid = batchQty.trim() !== '' && Number.isInteger(batchQtyNum) && batchQtyNum >= 0 && batchQtyNum <= 999
    const toggleBatchRarity = (rarity: string) =>
        setBatchRarities((prev) => (prev.includes(rarity) ? prev.filter((r) => r !== rarity) : [...prev, rarity]))
    const applyBatch = () => {
        if (batchQtyValid) prefillRows(batchTargets, () => batchQtyNum)
    }
    // 還沒確認的預填（有人訂購的影響配卡；無人訂購的影響剩卡與露天張數）
    const pendingPrefill = demandRows.filter((r) => isPrefilled(r) && pulledOf(r) !== null)
    const pendingEmptyPrefill = (emptyRows ?? []).filter((r) => isPrefilled(r) && pulledOf(r) !== null)
    // 無人訂購區塊收合、沒載入時，用伺服器算的數量（公布前提醒才不會漏掉）
    const pendingEmptyCount = emptyRows !== null ? pendingEmptyPrefill.length : (box?.prefilledEmptyCount ?? 0)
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
            prefilled: prefillDrafts[Number(skuId)] ?? false,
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

    // 前往露天上架：還有沒儲存的開出張數時，先問要不要儲存，避免導出時用到舊張數
    const goRuten = async () => {
        if (!box) return
        const target = `/admin/ruten/${encodeURIComponent(box.code)}`
        if (!dirty) {
            router.push(target)
            return
        }
        if (reasonMissing) {
            alert('還有沒儲存的開出張數，而且調低張數要先填原因，請填好原因並儲存後再前往。')
            return
        }
        if (!confirm('還有沒儲存的開出張數。要先儲存再前往露天上架嗎？\n（按「取消」留在這頁）')) return
        setSaving(true)
        try {
            if (await save()) router.push(target)
        } catch (e) {
            console.error(e)
            alert('儲存請求失敗，請確認網路狀態')
        } finally {
            setSaving(false)
        }
    }

    // ---------- 追加開盒 ----------
    const addOf = (r: SkuRow) => {
        const v = addDrafts[r.skuId]
        if (v === undefined || v.trim() === '') return 0
        const n = Number(v)
        return Number.isInteger(n) && n > 0 ? n : 0
    }
    const appendItems = Object.entries(addDrafts)
        .map(([skuId, v]) => ({ skuId: Number(skuId), add: Number(v) }))
        .filter((i) => Number.isInteger(i.add) && i.add > 0)
    const appendInvalid = Object.values(addDrafts).some((v) => {
        if (v.trim() === '') return false
        const n = Number(v)
        return !Number.isInteger(n) || n < 0 || n > 999
    })
    const appendTotal = appendItems.reduce((sum, i) => sum + i.add, 0)
    const enterAppend = () => {
        if (dirty) {
            alert('還有沒儲存的開出張數，請先「儲存張數」再追加開盒。')
            return
        }
        setAppendMode(true)
        setShowEmpty(true) // 無人訂購的品項也要能追加
    }
    const exitAppend = () => {
        if (appendItems.length > 0 && !confirm('放棄這次填的追加張數？')) return
        setAppendMode(false)
        setAddDrafts({})
    }
    const appendRows = [...demandRows, ...(emptyRows ?? [])]
    const appendBatchTargets = appendRows.filter((r) => appendRarities.includes(r.rarity))
    const appendBatchNum = Number(appendBatchQty)
    const appendBatchValid = appendBatchQty.trim() !== '' && Number.isInteger(appendBatchNum) && appendBatchNum >= 1 && appendBatchNum <= 999
    const applyAppendBatch = () => {
        if (!appendBatchValid) return
        setAddDrafts((prev) => ({ ...prev, ...Object.fromEntries(appendBatchTargets.map((r) => [r.skuId, String(appendBatchNum)])) }))
    }
    const submitAppend = async (backfill: boolean) => {
        setAppendChoiceOpen(false)
        setSaving(true)
        try {
            const res = await fetch(`/api/admin/boxes/${encodeURIComponent(code)}/pulled-add`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ items: appendItems, backfill }),
            })
            const data = await res.json()
            if (!data.success) {
                alert('追加失敗: ' + data.error)
                return
            }
            alert(data.message)
            setAddDrafts({})
            setAppendMode(false)
            apply(await loadSkus(code))
        } catch (e) {
            console.error(e)
            alert('追加請求失敗，請確認網路狀態')
        } finally {
            setSaving(false)
        }
    }
    const handleAppendSave = () => {
        if (appendInvalid || appendItems.length === 0) return
        // 已公布配卡：先選新開出的卡要不要先補給排隊的群友
        if (isPublished) setAppendChoiceOpen(true)
        else if (confirm(`確定追加 ${appendItems.length} 項、共 ${appendTotal} 張到開出張數？`)) submitAppend(false)
    }
    // 追加模式的輸入框：只填這次新開出的張數
    const appendInput = (r: SkuRow) => (
        <input
            type="number"
            inputMode="numeric"
            min={0}
            value={addDrafts[r.skuId] ?? ''}
            onChange={(e) => setAddDrafts((prev) => ({ ...prev, [r.skuId]: e.target.value }))}
            placeholder="+0"
            aria-label={`${r.cardNumber} ${r.rarity} 追加開出張數`}
            className={`w-16 h-11 text-center text-lg font-bold border rounded-lg ${addOf(r) > 0 ? 'border-sky-400 bg-sky-50' : 'bg-gray-50'}`}
        />
    )
    // 追加模式：原本 X + 追加 = 合計
    const appendLine = (r: SkuRow) => {
        const base = r.pulledQty ?? 0
        const add = addOf(r)
        return (
            <div className={`text-[11px] ${add > 0 ? 'text-sky-700 font-bold' : 'text-gray-500'}`}>
                原本 {base}
                {add > 0 && ` + ${add} = ${base + add}`}
            </div>
        )
    }
    const cell = (r: SkuRow, short = false) => (appendMode ? appendInput(r) : pulledInput(r, short))

    // ---------- 全部確認為正確 ----------
    const pendingAll = pendingPrefill.length + pendingEmptyCount
    const confirmAllPrefilled = async () => {
        if (dirty) {
            alert('還有沒儲存的開出張數，請先「儲存張數」。')
            return
        }
        if (!confirm(`確定把 ${pendingAll} 項預填的開出張數全部確認為正確？\n張數不會改變，只是清掉黃色「預填」標記。適合張數其實早就核對過的情況。`)) return
        setSaving(true)
        try {
            const res = await fetch(`/api/admin/boxes/${encodeURIComponent(code)}/prefill-confirm`, { method: 'POST' })
            const data = await res.json()
            alert(data.success ? data.message : '確認失敗: ' + data.error)
            apply(await loadSkus(code))
        } catch (e) {
            console.error(e)
            alert('請求失敗，請確認網路狀態')
        } finally {
            setSaving(false)
        }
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
            (pendingPrefill.length > 0
                ? `⚠️ 還有 ${pendingPrefill.length} 項有人訂購的開出張數是預填的、沒有確認過（黃色）：\n` +
                  pendingPrefill
                      .slice(0, 10)
                      .map((r) => `${r.cardNumber} ${r.rarity} × ${pulledOf(r)}`)
                      .join('\n') +
                  (pendingPrefill.length > 10 ? '\n…' : '') +
                  '\n確定實際開出這麼多？\n\n'
                : '') +
            (pendingEmptyCount > 0
                ? `⚠️ 無人訂購的還有 ${pendingEmptyCount} 項是預填的，剩卡張數可能不對。\n\n`
                : '')
        const msg =
            prefillWarn +
            (isPublished
                ? '已經公布過配卡結果，確定要依目前的開出張數重新計算並公布？玩家看到的結果會跟著改變。\n\n分卡分組連結會失效，需要重新產生。'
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

    // 預填標記與「✓ 正確」按鈕（有人訂購、無人訂購共用）
    const prefillTag = (r: SkuRow) => (
        <div className="flex items-center gap-2 text-[11px] text-amber-800">
            <span>預填</span>
            <button
                onClick={() => confirmPrefill(r)}
                aria-label={`${r.cardNumber} ${r.rarity} 確認開出張數正確`}
                className="font-bold border border-amber-300 bg-white px-1.5 rounded"
            >
                ✓ 正確
            </button>
        </div>
    )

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
                        <button
                            onClick={goRuten}
                            disabled={saving}
                            className="block w-full text-center bg-sky-600 text-white py-2 rounded-lg font-bold disabled:opacity-50"
                        >
                            🛒 前往露天批量上架 →
                        </button>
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

                {/* 追加開盒：同一個卡盒再開一盒，只填新開出的張數 */}
                {appendMode ? (
                    <div className="bg-sky-50 border border-sky-300 rounded-xl p-3 space-y-2 text-sm">
                        <p className="font-bold text-sky-900">📦 追加開盒中</p>
                        <p className="text-[11px] text-sky-900">
                            在每一行填<strong>這次新開出幾張</strong>（+N），存檔時加到原本的張數上，原本的紀錄不會被改動。有填的列會標藍色。
                            {isPublished && ' 存檔前會問新開出的卡要先補給還在排隊的群友，還是全部變剩卡。'}
                        </p>
                        <div className="text-xs font-bold text-slate-700">⚡ 依稀有度批次追加</div>
                        <div className="flex flex-wrap gap-1.5">
                            {box.rarities.map((rarity) => {
                                const on = appendRarities.includes(rarity)
                                return (
                                    <button
                                        key={rarity}
                                        onClick={() =>
                                            setAppendRarities((prev) => (prev.includes(rarity) ? prev.filter((x) => x !== rarity) : [...prev, rarity]))
                                        }
                                        aria-pressed={on}
                                        className={`text-xs font-bold px-2.5 py-1 rounded-full border ${
                                            on ? 'bg-slate-800 text-white border-slate-800' : 'bg-white text-slate-600 border-slate-300'
                                        }`}
                                    >
                                        {rarity}
                                    </button>
                                )
                            })}
                        </div>
                        <div className="flex items-center gap-2">
                            <span className="text-gray-500">+</span>
                            <input
                                type="number"
                                inputMode="numeric"
                                min={1}
                                max={999}
                                value={appendBatchQty}
                                onChange={(e) => setAppendBatchQty(e.target.value)}
                                placeholder="張數"
                                aria-label="批次追加的張數"
                                className="w-20 text-center text-sm border rounded-lg px-2 py-1.5 bg-white"
                            />
                            <button
                                onClick={applyAppendBatch}
                                disabled={!appendBatchValid || appendBatchTargets.length === 0 || emptyRows === null}
                                className="flex-1 bg-sky-600 text-white py-2 rounded-lg font-bold text-xs disabled:opacity-40"
                            >
                                {emptyRows === null
                                    ? '載入品項中...'
                                    : appendRarities.length === 0
                                      ? '請先選稀有度'
                                      : `每項 +${appendBatchValid ? appendBatchNum : 'N'}（${appendBatchTargets.length} 個品項）`}
                            </button>
                        </div>
                        <p className="text-[10px] text-gray-500">批次追加會覆蓋這些品項目前填的追加張數，可再逐項改。</p>
                    </div>
                ) : (
                    !isDraft &&
                    filledCount + (box.emptyCount > 0 ? 1 : 0) > 0 && (
                        <button
                            onClick={enterAppend}
                            disabled={saving}
                            className="w-full bg-white border border-sky-300 text-sky-800 py-2 rounded-xl font-bold text-sm disabled:opacity-40"
                        >
                            📦 追加開盒（同一品項再開一盒，只填新開出的張數）
                        </button>
                    )
                )}

                {/* 預填沒確認：一次全部確認（張數不變） */}
                {!appendMode && pendingAll > 0 && (
                    <div className="flex items-center gap-2 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2 text-xs text-amber-900">
                        <span className="flex-1 min-w-0">還有 {pendingAll} 項開出張數是預填、沒確認（黃色）</span>
                        <button
                            onClick={confirmAllPrefilled}
                            disabled={saving}
                            className="shrink-0 bg-white border border-amber-300 px-2 py-1 rounded font-bold disabled:opacity-40"
                        >
                            ✓ 全部確認為正確
                        </button>
                    </div>
                )}

                {/* 加速：未填的先帶入需求張數，再逐項改不符合的 */}
                {!appendMode && !isDraft && demandRows.length > 0 && (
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
                                className={`grid grid-cols-[1fr_auto_auto] gap-2 items-center px-3 py-2.5 ${
                                    appendMode ? (addOf(r) > 0 ? 'bg-sky-50' : '') : isPrefilled(r) ? 'bg-amber-50' : ''
                                }`}
                            >
                                <div className="min-w-0">
                                    <div className="text-xs text-gray-500">
                                        {r.cardNumber}
                                        <span className="ml-1.5 font-bold bg-slate-200 text-slate-700 px-1.5 rounded">{r.rarity}</span>
                                    </div>
                                    <div className="font-bold text-sm truncate">{r.name}</div>
                                    {appendMode && appendLine(r)}
                                    {!appendMode && isPrefilled(r) && prefillTag(r)}
                                    {!appendMode && diff !== null && diff < 0 && (
                                        <div className="text-[11px] text-red-600 font-bold">缺 {-diff} 張</div>
                                    )}
                                    {!appendMode && diff !== null && diff > 0 && (
                                        <div className="text-[11px] text-emerald-600">多 {diff} 張</div>
                                    )}
                                </div>
                                <span className="w-12 text-center text-2xl font-black text-emerald-600">{r.demand}</span>
                                {cell(r, diff !== null && diff < 0)}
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
                                {/* 依稀有度批次填：選稀有度與張數一次填入（黃色＝預填），再逐項改 */}
                                {!appendMode && emptyRows !== null && emptyRarities.length > 0 && (
                                    <div className="px-3 py-3 space-y-2 bg-amber-50/40">
                                        <div className="text-xs font-bold text-slate-700">⚡ 依稀有度批次填開出張數</div>
                                        <div className="flex flex-wrap gap-1.5">
                                            {emptyRarities.map((rarity) => {
                                                const on = batchRarities.includes(rarity)
                                                return (
                                                    <button
                                                        key={rarity}
                                                        onClick={() => toggleBatchRarity(rarity)}
                                                        aria-pressed={on}
                                                        className={`text-xs font-bold px-2.5 py-1 rounded-full border ${
                                                            on ? 'bg-slate-800 text-white border-slate-800' : 'bg-white text-slate-600 border-slate-300'
                                                        }`}
                                                    >
                                                        {rarity}
                                                    </button>
                                                )
                                            })}
                                        </div>
                                        <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-gray-600">
                                            <label className="flex items-center gap-1">
                                                <input type="radio" checked={batchOnlyEmpty} onChange={() => setBatchOnlyEmpty(true)} />
                                                只填還沒填的
                                            </label>
                                            <label className="flex items-center gap-1">
                                                <input type="radio" checked={!batchOnlyEmpty} onChange={() => setBatchOnlyEmpty(false)} />
                                                覆蓋已填的
                                            </label>
                                        </div>
                                        <div className="flex items-center gap-2">
                                            <input
                                                type="number"
                                                inputMode="numeric"
                                                min={0}
                                                max={999}
                                                value={batchQty}
                                                onChange={(e) => setBatchQty(e.target.value)}
                                                placeholder="張數"
                                                aria-label="批次填的開出張數"
                                                className="w-20 text-center text-sm border rounded-lg px-2 py-1.5 bg-white"
                                            />
                                            <button
                                                onClick={applyBatch}
                                                disabled={!batchQtyValid || batchTargets.length === 0}
                                                className="flex-1 bg-amber-500 text-white py-2 rounded-lg font-bold text-xs disabled:opacity-40"
                                            >
                                                {batchRarities.length === 0 ? '請先選稀有度' : `套用到 ${batchTargets.length} 個品項`}
                                            </button>
                                        </div>
                                        <p className="text-[10px] text-gray-500">
                                            套用後標黃色（預填），開盒對照時逐項改或按「✓ 正確」，按「儲存張數」才生效。
                                            {pendingEmptyPrefill.length > 0 && (
                                                <strong className="text-amber-800">　還有 {pendingEmptyPrefill.length} 項預填沒確認</strong>
                                            )}
                                        </p>
                                    </div>
                                )}
                                {emptyRows === null ? (
                                    <p className="px-3 py-2 text-xs text-gray-400">載入中...</p>
                                ) : (
                                    emptyRows.map((r) => (
                                        <div
                                            key={r.skuId}
                                            className={`grid grid-cols-[1fr_auto] gap-2 items-center px-3 py-2 ${
                                                appendMode ? (addOf(r) > 0 ? 'bg-sky-50' : '') : isPrefilled(r) ? 'bg-amber-50' : ''
                                            }`}
                                        >
                                            <div className="min-w-0">
                                                <div className="text-xs text-gray-500">
                                                    {r.cardNumber}
                                                    <span className="ml-1.5 font-bold bg-slate-200 text-slate-700 px-1.5 rounded">{r.rarity}</span>
                                                </div>
                                                <div className="text-sm truncate">{r.name}</div>
                                                {appendMode && appendLine(r)}
                                                {!appendMode && isPrefilled(r) && prefillTag(r)}
                                            </div>
                                            {cell(r)}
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
                {appendMode ? (
                <div className="max-w-md mx-auto flex gap-2">
                    <button
                        onClick={exitAppend}
                        disabled={saving}
                        className="flex-1 bg-slate-200 text-slate-800 py-3 rounded-lg font-bold text-sm disabled:opacity-50"
                    >
                        取消追加
                    </button>
                    <button
                        onClick={handleAppendSave}
                        disabled={saving || appendInvalid || appendItems.length === 0}
                        className="flex-1 bg-sky-600 text-white py-3 rounded-lg font-bold text-sm disabled:opacity-50"
                    >
                        {saving ? '處理中...' : appendInvalid ? '追加張數格式錯誤' : `💾 儲存追加（${appendItems.length} 項 +${appendTotal}）`}
                    </button>
                </div>
                ) : (
                <div className="max-w-md mx-auto flex gap-2">
                    <button
                        onClick={handleSave}
                        disabled={saving || !dirty || reasonMissing}
                        className="flex-1 bg-slate-200 text-slate-800 py-3 rounded-lg font-bold text-sm disabled:opacity-50"
                    >
                        {saving ? '處理中...' : '💾 儲存張數'}
                    </button>
                    {isDraft ? (
                        <button
                            onClick={goRuten}
                            disabled={saving}
                            className="flex-1 text-center bg-sky-600 text-white py-3 rounded-lg font-bold text-sm disabled:opacity-50"
                        >
                            {dirty ? '💾 儲存並前往露天' : '🛒 露天上架'}
                        </button>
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
                )}
            </div>

            {/* 追加開盒（已公布配卡）：新開出的卡要先補給排隊的群友，還是全部變剩卡 */}
            {appendChoiceOpen && (
                <div className="fixed inset-0 z-30 bg-black/40 flex items-end sm:items-center justify-center p-4" role="dialog" aria-modal="true">
                    <div className="bg-white rounded-2xl shadow-xl w-full max-w-sm p-5 space-y-3">
                        <h2 className="font-bold text-slate-800">
                            追加 {appendItems.length} 項、共 {appendTotal} 張
                        </h2>
                        <p className="text-xs text-gray-600">已經公布配卡了。新開出的卡要怎麼處理？</p>
                        <button onClick={() => submitAppend(true)} className="w-full bg-sky-600 text-white py-2.5 rounded-lg font-bold text-sm">
                            先補給還在排隊、沒配到的群友
                        </button>
                        <p className="text-[11px] text-gray-500 -mt-1">
                            依號碼牌順序補；已結帳、退過這張卡的群友不補（和退卡遞補相同）。補完剩下的才變剩卡。
                        </p>
                        <button
                            onClick={() => submitAppend(false)}
                            className="w-full border border-slate-300 text-slate-700 py-2.5 rounded-lg font-bold text-sm"
                        >
                            全部變成剩卡
                        </button>
                        <button onClick={() => setAppendChoiceOpen(false)} className="w-full text-xs text-gray-500 underline">
                            取消
                        </button>
                    </div>
                </div>
            )}
        </main>
    )
}
