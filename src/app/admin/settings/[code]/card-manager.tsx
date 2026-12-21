'use client'

import Link from 'next/link'
import { useEffect, useRef, useState } from 'react'
import RarityPicker from './rarity-picker'
import VariantPicker, { createEmptyVariantRows, type VariantRow } from './variant-picker'
import { cardName, cardNameMatches } from '@/lib/box/display-name'
import { ask, notify } from '@/app/_components/dialog'
import { CardImageBar, CardImageSlot, uploadCardImage, useCardImages } from './card-image'
import ReferenceFill from './reference-fill'
import RarityBatch from './rarity-batch'
import { inCardRange, parseCardRange } from '@/lib/box/card-range'
import CardListCheck from './card-list-check'
import type { RenamedCard } from './yugipedia-names'
import { sortRarities } from '@/lib/box/rarity'
import { isSingleVariant, nextAutoItemCode, normalizeItemVariants } from '@/lib/box/category'

// 卡盒設定頁「卡表」分頁的卡片管理：切到分頁時才載入卡片清單
// - 清單固定高度、框內捲動；快速篩選「無中文名」「無卡圖」找出要補的卡
// - 新增一張卡、編輯卡號 / 卡名 / 卡圖 / 稀有度、刪除卡
// - 卡圖：每一列最前面的格子直接上傳（選圖、Ctrl+V 貼上、拖曳，見 card-image）；編輯表單保留貼網址當備用
// - 補參考卡圖：沒有卡圖的卡一鍵從 Yugipedia 補日版卡圖（見 reference-fill），有進度條；
//   卡號與卡名不符而沒補的卡，在那一列標出原因（只在這次開著頁面時顯示，改了卡名就不再標）
// - 用 Yugipedia 檢查卡表：少收錄、多出來的卡號、卡號與卡名不符（見 card-list-check），不符的卡一樣在那一列標出
// - 稀有度篩選、卡號範圍勾選（例 18～30）；已選的卡可批次改稀有度名稱或刪除某個稀有度（見 rarity-batch）
// - 每一列：卡名一行、稀有度另起一行，稀有度再多卡名也不會被擠掉；手機上卡號放在卡名上面
// - 批次刪除（例如匯錯卡表）：勾選卡片，或搜尋後「全選目前列表」，再按「刪除已選」
// - 有人訂過（含已取消）的稀有度不能移除、卡不能刪除（伺服器也會再檢查）；有訂購紀錄的卡仍可勾選來處理其他稀有度，刪卡時略過
//   周邊在進行中上架已導出的不能勾選

type Sku = {
    id: number
    rarity: string
    ticketCount: number
    locked?: boolean
    rutenLocked?: boolean
    activeQty?: number
    activeExported?: boolean
}
// name：日文官方卡名（周邊為商品名稱）；nameZh：中文卡名（沒有時顯示 name）
type Card = { id: number; cardNumber: string; name: string; nameZh: string | null; imageUrl: string | null; skus: Sku[] }
type Form = { cardNumber: string; name: string; nameZh: string; imageUrl: string; rarities: string[]; variants: VariantRow[] }

const emptyForm: Form = { cardNumber: '', name: '', nameZh: '', imageUrl: '', rarities: [], variants: createEmptyVariantRows() }

// 快速篩選：找出還要補中文名 / 卡圖的卡
type Filter = 'all' | 'noZh' | 'noImg'
const FILTER_LABELS: Record<Filter, string> = { all: '全部', noZh: '無中文名', noImg: '無卡圖' }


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

// locked：這頁有其他長時間操作（匯入卡表）進行中；補參考卡圖中也鎖住，只剩補圖的「停止」能按（onFillingChange 告訴設定頁）
export default function CardManager({
    code,
    onChanged,
    locked = false,
    onFillingChange,
    itemMode = false,
    wikiImport = true,
}: {
    code: string
    onChanged: () => void
    locked?: boolean
    onFillingChange?: (task: '補參考卡圖' | '檢查卡表' | null) => void
    itemMode?: boolean
    wikiImport?: boolean
}) {
    const [filling, setFilling] = useState(false)
    const [checking, setChecking] = useState(false)
    const blocked = locked || filling || checking
    useEffect(() => onFillingChange?.(filling ? '補參考卡圖' : checking ? '檢查卡表' : null), [filling, checking, onFillingChange])
    const [cards, setCards] = useState<Card[] | null | undefined>(undefined) // undefined = 還沒載入
    const [keyword, setKeyword] = useState('')
    const [filter, setFilter] = useState<Filter>('all')
    const [rarityFilter, setRarityFilter] = useState('') // '' = 全部稀有度
    const [range, setRange] = useState({ from: '', to: '' }) // 卡號範圍勾選
    const [adding, setAdding] = useState<Form | null>(null)
    // 每次開新表單或「儲存並繼續新增」遞增，確保 VariantPicker 重置回預設的「只有一種」
    const [addSeq, setAddSeq] = useState(0)
    // 周邊新增商品時可先拍照／選圖（本地預覽），按下新增後自動上傳到 R2
    const [pendingPhoto, setPendingPhoto] = useState<{ file: File; previewUrl: string } | null>(null)
    const [showUrlInput, setShowUrlInput] = useState(false)
    const addPhotoInputRef = useRef<HTMLInputElement>(null)
    const autoOpenedRef = useRef(false)
    // initialImageUrl：開始編輯時的卡圖；儲存時卡圖網址沒改就不送，避免蓋掉編輯中用卡圖格子上傳的新圖
    const [editing, setEditing] = useState<{ id: number; form: Form; initialImageUrl: string } | null>(null)
    const [busy, setBusy] = useState(false)
    // 批次刪除勾選的卡（只能勾沒有訂購紀錄的）
    const [selected, setSelected] = useState<Set<number>>(new Set())
    // 補參考卡圖時卡號與卡名不符的卡：卡號 → 當時的卡名與原因
    const [mismatch, setMismatch] = useState<Map<string, { name: string; reason: string }>>(new Map())

    // 卡圖上傳 / 移除後只更新這張卡（不重新載入整份清單，捲動位置不跳）
    const images = useCardImages((cardId, imageUrl) =>
        setCards((prev) => prev?.map((c) => (c.id === cardId ? { ...c, imageUrl } : c)) ?? prev),
        blocked
    )

    const clearPendingPhoto = () => {
        setPendingPhoto((prev) => {
            if (prev) URL.revokeObjectURL(prev.previewUrl)
            return null
        })
    }

    useEffect(() => {
        return () => {
            if (pendingPhoto) URL.revokeObjectURL(pendingPhoto.previewUrl)
        }
    }, [pendingPhoto])

    const reload = async () => {
        const next = await loadCards(code)
        setCards(next)
        setSelected(new Set())
        onChanged()
        return next
    }

    const toggleSelect = (id: number) =>
        setSelected((prev) => {
            const next = new Set(prev)
            if (next.has(id)) next.delete(id)
            else next.add(id)
            return next
        })

    const handleBatchDelete = async () => {
        const picked = (cards ?? []).filter((c) => selected.has(c.id))
        if (picked.length === 0) return
        const preview = picked
            .slice(0, 10)
            .map((c) => `${c.cardNumber} ${cardName(c)}`)
            .join('\n')
        const withQty = picked.filter((c) => activeQtyOf(c) > 0).length
        const usedCount = picked.filter(isUsed).length
        // 勾的全是有訂購紀錄的卡：不跳確認也不送出
        if (usedCount === picked.length) {
            await notify(`勾選的${itemMode ? '商品' : '卡'}都有訂購紀錄，不能刪除。`, { title: '無法刪除' })
            return
        }
        const qtyNote =
            (withQty > 0 ? `\n\n其中 ${withQty} 項在這次露天上架已填了數量，刪除後數量會一起清掉。` : '') +
            (usedCount > 0 ? `\n\n其中 ${usedCount} 張有訂購紀錄，不會刪除（略過）。` : '')
        if (
            !(await ask(`確定刪除已選的 ${picked.length} ${itemMode ? '項商品' : '張卡'}？\n\n${preview}${picked.length > 10 ? `\n…等 ${picked.length} ${itemMode ? '項' : '張'}` : ''}${qtyNote}\n\n刪除後無法復原。`, {
                danger: true,
                confirmText: '刪除',
            }))
        )
            return
        setBusy(true)
        try {
            const res = await fetch(`/api/admin/boxes/${encodeURIComponent(code)}/cards/batch-delete`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ cardIds: picked.map((c) => c.id) }),
            })
            const data = await res.json()
            await notify(data.success ? data.message : data.error, data.success ? {} : { title: '刪除失敗' })
            await reload()
        } catch (e) {
            console.error(e)
            await notify('刪除請求失敗，請確認網路狀態', { title: '刪除失敗' })
        } finally {
            setBusy(false)
        }
    }

    useEffect(() => {
        let ignore = false
        loadCards(code).then((c) => {
            if (ignore) return
            setCards(c)
            // 剛建好的周邊（0 商品）：自動展開新增表單，省去多點一次
            if (itemMode && c && c.length === 0 && !autoOpenedRef.current) {
                autoOpenedRef.current = true
                setAdding({ ...emptyForm, cardNumber: nextAutoItemCode([]), variants: createEmptyVariantRows() })
            }
        })
        return () => {
            ignore = true
        }
    }, [code, itemMode])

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
                await notify(data.error, { title: '操作失敗' })
                return null
            }
            await reload()
            return data
        } catch (e) {
            console.error(e)
            await notify('請求失敗，請確認網路或伺服器狀態', { title: '操作失敗' })
            return null
        } finally {
            setBusy(false)
        }
    }

    const toBody = (f: Form) =>
        itemMode
            ? {
                  cardNumber: f.cardNumber,
                  name: f.name,
                  nameZh: f.nameZh,
                  imageUrl: f.imageUrl,
                  variants: f.variants.map((v) => ({ ...(v.skuId !== undefined ? { skuId: v.skuId } : {}), name: v.name })),
              }
            : {
                  cardNumber: f.cardNumber,
                  name: f.name,
                  nameZh: f.nameZh,
                  imageUrl: f.imageUrl,
                  rarities: f.rarities,
              }

    const handleAdd = async (keepOpen = false) => {
        if (!adding) return
        setBusy(true)
        try {
            const res = await fetch(`/api/admin/boxes/${encodeURIComponent(code)}/cards`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(toBody(adding)),
            })
            const data = await res.json()
            if (!data.success) {
                await notify(data.error, { title: '操作失敗' })
                return
            }
            if (pendingPhoto && typeof data.cardId === 'number') {
                try {
                    await uploadCardImage(data.cardId, pendingPhoto.file, undefined, code)
                } catch (e) {
                    console.error(e)
                    await notify(
                        `商品已建立，但圖片上傳失敗：${e instanceof Error ? e.message : '請確認網路狀態'}。可稍後點商品左側圖片格重新上傳。`,
                        { title: '圖片上傳失敗' }
                    )
                }
            }
            clearPendingPhoto()
            setShowUrlInput(false)
            const latest = await reload()
            if (keepOpen && itemMode) {
                setAddSeq((n) => n + 1)
                setAdding({
                    ...emptyForm,
                    cardNumber: nextAutoItemCode((latest ?? []).map((c) => c.cardNumber)),
                    variants: createEmptyVariantRows(),
                })
            } else {
                setAdding(null)
            }
        } catch (e) {
            console.error(e)
            await notify('請求失敗，請確認網路或伺服器狀態', { title: '操作失敗' })
        } finally {
            setBusy(false)
        }
    }

    const handleSave = async () => {
        if (!editing) return
        const { imageUrl, ...rest } = toBody(editing.form)
        const body = imageUrl.trim() === editing.initialImageUrl ? rest : { ...rest, imageUrl }
        if (await send(`/api/admin/cards/${editing.id}`, 'PATCH', body)) {
            setEditing(null)
            setShowUrlInput(false)
        }
    }

    const handleDelete = async (c: Card) => {
        const qty = activeQtyOf(c)
        const qtyNote = qty > 0 ? `\n\n這項在這次露天上架已填了 ${qty} 件，刪除後數量會一起清掉。` : ''
        if (!(await ask(`確定刪除 ${c.cardNumber} ${cardName(c)}？${qtyNote}`, { danger: true, confirmText: '刪除' }))) return
        await send(`/api/admin/cards/${c.id}`, 'DELETE')
    }

    const kw = keyword.trim().toLowerCase()
    const matchesFilter = (c: Card) => (filter === 'noZh' ? !c.nameZh : filter === 'noImg' ? !c.imageUrl : true)
    // 篩選的稀有度已不存在（例如剛批次刪除）時視同全部
    const activeRarity = (cards ?? []).some((c) => c.skus.some((s) => s.rarity === rarityFilter)) ? rarityFilter : ''
    const list = (cards ?? []).filter(
        (c) =>
            matchesFilter(c) &&
            (!activeRarity || c.skus.some((s) => s.rarity === activeRarity)) &&
            (!kw || c.cardNumber.toLowerCase().includes(kw) || cardNameMatches(c, kw))
    )
    const filterCounts: Record<Filter, number> = {
        all: cards?.length ?? 0,
        noZh: (cards ?? []).filter((c) => !c.nameZh).length,
        noImg: (cards ?? []).filter((c) => !c.imageUrl).length,
    }
    const field = 'w-full text-sm border rounded-lg px-2 py-1 bg-gray-50'
    const isSkuLocked = (s: Sku) => s.locked ?? s.ticketCount > 0
    // 能不能刪除：卡有訂購紀錄、周邊在進行中上架已導出就擋（伺服器 lib/box/card-delete 同規則）；周邊只填了數量的可以刪，數量一起清
    const isUsed = (c: Card) => c.skus.some((s) => s.ticketCount > 0 || (itemMode && !!s.activeExported))
    const activeQtyOf = (c: Card) => (itemMode ? c.skus.reduce((sum, s) => sum + (s.activeQty ?? 0), 0) : 0)
    const usedTitle = itemMode ? '這次露天上架已導出，不能刪除' : '已有訂購紀錄，不能刪除'
    // 能不能勾選：周邊在進行中上架已導出的不能勾；卡盒的卡都能勾（有訂購紀錄的仍可批次處理其他稀有度，刪卡時略過）
    const canSelect = (c: Card) => !itemMode || !isUsed(c)
    const selectableInList = list.filter(canSelect)
    const cardRange = parseCardRange(range.from, range.to)
    const inRangeList = cardRange ? selectableInList.filter((c) => inCardRange(c.cardNumber, cardRange)) : []
    const selectRange = () =>
        setSelected((prev) => {
            const next = new Set(prev)
            inRangeList.forEach((c) => next.add(c.id))
            return next
        })
    const allListSelected = selectableInList.length > 0 && selectableInList.every((c) => selected.has(c.id))
    const toggleSelectList = () =>
        setSelected((prev) => {
            const next = new Set(prev)
            if (allListSelected) selectableInList.forEach((c) => next.delete(c.id))
            else selectableInList.forEach((c) => next.add(c.id))
            return next
        })
    const boxRarities = [...new Set((cards ?? []).flatMap((c) => c.skus.map((s) => s.rarity)))]
    const rarityCounts = sortRarities(
        boxRarities.map((rarity) => ({ rarity, count: (cards ?? []).filter((c) => c.skus.some((s) => s.rarity === rarity)).length })),
        (r) => r.rarity
    )

    const mismatchOf = (c: Card) => {
        const m = mismatch.get(c.cardNumber)
        return m && m.name === c.name ? m.reason : null
    }
    // 補參考卡圖、檢查卡表找到的不符：記下當時的卡名，改了卡名就不再標
    const markMismatch = (list: { cardNumber: string; reason: string }[]) =>
        setMismatch(new Map(list.map((m) => [m.cardNumber, { name: cards?.find((c) => c.cardNumber === m.cardNumber)?.name ?? '', reason: m.reason }])))
    const applyRenamed = (renamed: RenamedCard[]) =>
        setCards(
            (prev) =>
                prev?.map((c) => {
                    const r = renamed.find((x) => x.cardId === c.id)
                    return r ? { ...c, name: r.name, nameZh: r.nameZh } : c
                }) ?? prev
        )

    const formFields = (f: Form, set: (f: Form) => void, lockedRarities: string[] = [], editCard?: Card) =>
        itemMode ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs text-gray-600">
                <label className="space-y-0.5 sm:col-span-2">
                    <span className="font-bold text-slate-700">商品名稱 *</span>
                    <input
                        value={f.name}
                        onChange={(e) => set({ ...f, name: e.target.value })}
                        placeholder="例：KMC 第一層透明卡套 60×87mm 100入"
                        className={field}
                    />
                </label>
                <div className="space-y-1 sm:col-span-2">
                    <span className="font-bold text-slate-700 block">款式（選填，沒有不同款式就留空）</span>
                    <VariantPicker
                        key={editCard ? `edit-${editCard.id}` : `add-${addSeq}`}
                        itemName={f.name}
                        value={f.variants}
                        onChange={(variants) => set({ ...f, variants })}
                        boxVariants={boxRarities}
                        isEditing={!!editCard}
                    />
                </div>
                {/* 手機直接拍照 / 從相簿選圖；圖片網址改收進折疊選填 */}
                <div className="space-y-1.5 sm:col-span-2">
                    <span className="font-bold text-slate-700 block">商品圖（選填）</span>
                    {editCard ? (
                        <div className="flex items-center gap-3">
                            <span className="w-14 h-14 shrink-0 rounded-lg border bg-white overflow-hidden flex items-center justify-center text-[11px] text-gray-400">
                                {editCard.imageUrl ? (
                                    // eslint-disable-next-line @next/next/no-img-element
                                    <img src={editCard.imageUrl} alt="" className="w-full h-full object-cover" />
                                ) : (
                                    '無圖'
                                )}
                            </span>
                            <div className="flex flex-wrap gap-2">
                                <button
                                    type="button"
                                    onClick={() => images.openPicker(editCard)}
                                    disabled={busy || !!images.uploading[editCard.id]}
                                    className="px-3 py-2 rounded-lg bg-white border border-slate-300 text-slate-800 font-bold text-xs hover:bg-slate-50 disabled:opacity-40"
                                >
                                    {images.uploading[editCard.id] ? '上傳中…' : editCard.imageUrl ? '📷 拍照 / 更換商品圖' : '📷 拍照 / 從相簿選圖'}
                                </button>
                                {editCard.imageUrl && (
                                    <button
                                        type="button"
                                        onClick={() => images.remove(editCard)}
                                        disabled={busy || !!images.uploading[editCard.id]}
                                        className="px-2.5 py-2 rounded-lg border border-red-200 text-red-700 text-xs disabled:opacity-40"
                                    >
                                        移除圖片
                                    </button>
                                )}
                            </div>
                        </div>
                    ) : (
                        <div className="flex items-center gap-3">
                            <span className="w-14 h-14 shrink-0 rounded-lg border bg-white overflow-hidden flex items-center justify-center text-[11px] text-gray-400">
                                {pendingPhoto ? (
                                    // eslint-disable-next-line @next/next/no-img-element
                                    <img src={pendingPhoto.previewUrl} alt="" className="w-full h-full object-cover" />
                                ) : (
                                    '無圖'
                                )}
                            </span>
                            <div className="flex flex-wrap gap-2">
                                <button
                                    type="button"
                                    onClick={() => addPhotoInputRef.current?.click()}
                                    disabled={busy}
                                    className="px-3 py-2 rounded-lg bg-white border border-slate-300 text-slate-800 font-bold text-xs hover:bg-slate-50 disabled:opacity-40"
                                >
                                    {pendingPhoto ? '📷 重選 / 重拍' : '📷 拍照 / 從相簿選圖'}
                                </button>
                                {pendingPhoto && (
                                    <button
                                        type="button"
                                        onClick={clearPendingPhoto}
                                        disabled={busy}
                                        className="px-2.5 py-2 rounded-lg border border-red-200 text-red-700 text-xs disabled:opacity-40"
                                    >
                                        取消選圖
                                    </button>
                                )}
                            </div>
                        </div>
                    )}
                    <button
                        type="button"
                        onClick={() => setShowUrlInput((v) => !v)}
                        className="text-[11px] text-gray-500 underline"
                    >
                        {showUrlInput ? '隱藏圖片網址欄位 ▴' : '改貼圖片網址（進階）▾'}
                    </button>
                    {showUrlInput && (
                        <input
                            value={f.imageUrl}
                            onChange={(e) => set({ ...f, imageUrl: e.target.value })}
                            placeholder="https://..."
                            className={field}
                        />
                    )}
                </div>
                <label className="space-y-0.5 sm:col-span-2">
                    <span>編號（選填，留空自動編號；露天料號會自動加上這個周邊型錄的代號「{code}-」）</span>
                    <input
                        value={f.cardNumber}
                        onChange={(e) => set({ ...f, cardNumber: e.target.value })}
                        placeholder="例：001"
                        className={field}
                    />
                </label>
                {lockedRarities.length > 0 && (
                    <p className="sm:col-span-2 text-[10px] text-amber-700">
                        標 ★ 的 {lockedRarities.join('、')} 進行中上架已有數量或已導出，不能移除（可以直接改名）。如果導出後其實沒有上傳到露天，可以到露天導出頁清除導出標記。
                    </p>
                )}
            </div>
        ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs text-gray-600">
                <label className="space-y-0.5">
                    <span>卡號 *</span>
                    <input value={f.cardNumber} onChange={(e) => set({ ...f, cardNumber: e.target.value })} className={field} />
                </label>
                <label className="space-y-0.5">
                    <span>日文卡名 *</span>
                    <input value={f.name} onChange={(e) => set({ ...f, name: e.target.value })} className={field} />
                </label>
                <label className="space-y-0.5">
                    <span>中文卡名（沒填時顯示日文卡名）</span>
                    <input value={f.nameZh} onChange={(e) => set({ ...f, nameZh: e.target.value })} className={field} />
                </label>
                <label className="space-y-0.5">
                    <span>卡圖網址（選填；一般用清單左邊的卡圖格子直接上傳）</span>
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

    const visibleFilters: Filter[] = itemMode ? ['all', 'noImg'] : ['all', 'noZh', 'noImg']
    const startAdding = () => {
        setAddSeq((n) => n + 1)
        setAdding(
            itemMode
                ? {
                      ...emptyForm,
                      cardNumber: nextAutoItemCode((cards ?? []).map((c) => c.cardNumber)),
                      variants: createEmptyVariantRows(),
                  }
                : emptyForm
        )
    }
    const itemVariantsValid = (variants: VariantRow[]) =>
        !('error' in normalizeItemVariants(variants.map((v) => ({ skuId: v.skuId, name: v.name }))))
    const canSubmitAdd = itemMode
        ? !busy && !!adding?.name.trim() && itemVariantsValid(adding?.variants ?? [])
        : !busy && !!adding?.cardNumber.trim() && !!adding?.name.trim() && (adding?.rarities.length ?? 0) > 0
    const canSubmitEdit = (f: Form) =>
        itemMode
            ? !busy && !!f.cardNumber.trim() && !!f.name.trim() && itemVariantsValid(f.variants)
            : !busy && !!f.cardNumber.trim() && !!f.name.trim() && f.rarities.length > 0

    return (
        <section className="bg-white rounded-xl shadow-sm border border-slate-200">
            <h2 className="px-5 py-4 text-sm font-bold text-slate-700">
                {itemMode ? '📦 商品管理（新增 / 編輯 / 刪除商品）' : '🃏 卡片管理（新增 / 編輯 / 刪除單張卡）'}
            </h2>
                <div className="border-t px-5 py-4 space-y-3">
                    {cards === undefined ? (
                        <p className="text-xs text-gray-400">{itemMode ? '載入商品中...' : '載入卡片中...'}</p>
                    ) : cards === null ? (
                        <p className="text-xs text-red-500">{itemMode ? '商品載入失敗，請重新整理。' : '卡片載入失敗，請重新整理。'}</p>
                    ) : (
                        <>
                            <div className="flex gap-2">
                                <input
                                    value={keyword}
                                    onChange={(e) => setKeyword(e.target.value)}
                                    placeholder={itemMode ? '搜尋編號 / 商品名稱' : '搜尋卡號 / 卡名'}
                                    aria-label={itemMode ? '搜尋編號或商品名稱' : '搜尋卡號或卡名'}
                                    className="flex-1 min-w-0 text-sm border rounded-lg px-3 py-1.5"
                                />
                                {!adding && (
                                    <button
                                        onClick={startAdding}
                                        disabled={blocked}
                                        className="shrink-0 text-xs bg-slate-800 text-white px-3 rounded-lg font-bold disabled:opacity-40"
                                    >
                                        {itemMode ? '＋ 新增商品' : '＋ 新增卡片'}
                                    </button>
                                )}
                            </div>

                            <fieldset disabled={blocked} className="min-w-0 space-y-3">
                            {adding && (
                                <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-2">
                                    <div className="text-xs font-bold text-slate-700">{itemMode ? '新增商品' : '新增卡片'}</div>
                                    {formFields(adding, setAdding)}
                                    <div className="flex justify-end gap-2 text-xs">
                                        <button
                                            onClick={() => {
                                                clearPendingPhoto()
                                                setShowUrlInput(false)
                                                setAdding(null)
                                            }}
                                            disabled={busy}
                                            className="underline text-gray-500 px-2"
                                        >
                                            取消
                                        </button>
                                        {itemMode && (
                                            <button
                                                onClick={() => handleAdd(true)}
                                                disabled={!canSubmitAdd}
                                                className="border border-slate-800 text-slate-800 bg-white px-3 py-1.5 rounded-lg font-bold disabled:opacity-40"
                                            >
                                                {busy ? '儲存中…' : '儲存並繼續新增'}
                                            </button>
                                        )}
                                        <button
                                            onClick={() => handleAdd(false)}
                                            disabled={!canSubmitAdd}
                                            className="bg-slate-800 text-white px-3 py-1.5 rounded-lg font-bold disabled:opacity-40"
                                        >
                                            {busy ? '處理中…' : '新增'}
                                        </button>
                                    </div>
                                </div>
                            )}

                            <div className="flex flex-wrap items-center gap-1.5 text-xs">
                                <span className="text-gray-500">篩選：</span>
                                {visibleFilters.map((f) => (
                                    <button
                                        key={f}
                                        onClick={() => setFilter(f)}
                                        aria-pressed={filter === f}
                                        disabled={f !== 'all' && filterCounts[f] === 0 && filter !== f}
                                        className={`px-2 py-0.5 rounded-full border disabled:opacity-40 ${
                                            filter === f ? 'bg-slate-800 text-white border-slate-800' : 'bg-white text-slate-600 border-slate-300'
                                        }`}
                                    >
                                        {f === 'noImg' && itemMode ? '無商品圖' : FILTER_LABELS[f]} {filterCounts[f]}
                                    </button>
                                ))}
                                {!itemMode && rarityCounts.length > 1 && (
                                    <select
                                        value={activeRarity}
                                        onChange={(e) => setRarityFilter(e.target.value)}
                                        aria-label="依稀有度篩選"
                                        className={`border rounded-full px-2 py-0.5 ${activeRarity ? 'bg-slate-800 text-white border-slate-800' : 'bg-white text-slate-600 border-slate-300'}`}
                                    >
                                        <option value="">稀有度：全部</option>
                                        {rarityCounts.map((r) => (
                                            <option key={r.rarity} value={r.rarity}>
                                                {r.rarity}（{r.count} 張）
                                            </option>
                                        ))}
                                    </select>
                                )}
                            </div>

                            {wikiImport && <CardListCheck code={code} disabled={busy} onRenamed={applyRenamed} onMismatch={markMismatch} onBusyChange={setChecking} />}
                            </fieldset>

                            {wikiImport && (
                                <ReferenceFill
                                    code={code}
                                    missing={cards.filter((c) => !c.imageUrl).length}
                                    disabled={busy || locked || checking}
                                    onRunningChange={setFilling}
                                    onFilled={(cardId, imageUrl) =>
                                        setCards((prev) => prev?.map((c) => (c.id === cardId ? { ...c, imageUrl } : c)) ?? prev)
                                    }
                                    onRenamed={applyRenamed}
                                    onMismatch={markMismatch}
                                />
                            )}

                            <fieldset disabled={blocked} className="min-w-0 space-y-3">

                            <p className="text-[10px] text-gray-400">
                                {itemMode
                                    ? `共 ${cards.length} 項商品${kw || filter !== 'all' || activeRarity ? `，符合 ${list.length} 項` : ''}。已經在露天上架或有設定上架數量的款式以 ★ 標示，不能移除或刪除（若導出後其實沒有上傳到露天，才可到露天導出頁清除導出標記）。`
                                    : `共 ${cards.length} 張卡${kw || filter !== 'all' || activeRarity ? `，符合 ${list.length} 張` : ''}。有人訂過的稀有度以 ★ 標示，不能移除；有訂購紀錄的卡不能刪除。`}
                            </p>

                            {/* 勾選、批次刪除、批次處理稀有度 */}
                            {cards.length > 0 && (
                                <div className="flex flex-wrap items-center gap-2 text-xs">
                                    {!itemMode && (
                                        <span className="w-full flex flex-wrap items-center gap-1.5">
                                            <span className="text-gray-500">卡號範圍：從</span>
                                            <input
                                                value={range.from}
                                                onChange={(e) => setRange({ ...range, from: e.target.value })}
                                                placeholder="例 18"
                                                aria-label="卡號範圍起點"
                                                className="w-20 border rounded px-1.5 py-1 bg-white"
                                            />
                                            <span className="text-gray-500">到</span>
                                            <input
                                                value={range.to}
                                                onChange={(e) => setRange({ ...range, to: e.target.value })}
                                                placeholder="例 30"
                                                aria-label="卡號範圍終點"
                                                className="w-20 border rounded px-1.5 py-1 bg-white"
                                            />
                                            <button
                                                onClick={selectRange}
                                                disabled={busy || inRangeList.length === 0}
                                                className="border border-slate-300 px-2 py-1 rounded disabled:opacity-40"
                                            >
                                                勾選這段{cardRange ? `（${inRangeList.length} 張）` : ''}
                                            </button>
                                        </span>
                                    )}
                                    <button
                                        onClick={toggleSelectList}
                                        disabled={busy || selectableInList.length === 0}
                                        className="border border-slate-300 px-2 py-1 rounded disabled:opacity-40"
                                    >
                                        {allListSelected ? '取消全選目前列表' : `全選目前列表（${selectableInList.length} ${itemMode ? '項可刪' : '張'}）`}
                                    </button>
                                    {selected.size > 0 && (
                                        <>
                                            <button onClick={() => setSelected(new Set())} disabled={busy} className="underline text-gray-500">
                                                清除選取
                                            </button>
                                            <button
                                                onClick={handleBatchDelete}
                                                disabled={busy}
                                                className="ml-auto bg-red-600 text-white px-3 py-1 rounded font-bold disabled:opacity-40"
                                            >
                                                🗑️ 刪除已選 {selected.size} {itemMode ? '項' : '張'}
                                            </button>
                                            {!itemMode && (
                                                <RarityBatch
                                                    code={code}
                                                    cards={cards.filter((c) => selected.has(c.id))}
                                                    disabled={busy}
                                                    onDone={async () => {
                                                        await reload()
                                                    }}
                                                />
                                            )}
                                        </>
                                    )}
                                </div>
                            )}
                            {/* 清單固定高度、框內捲動：搜尋與新增一直留在上面，頁面不會被拉長 */}
                            <div className="max-h-[60vh] overflow-y-auto divide-y divide-gray-100 border rounded-lg px-2 text-xs">
                                {list.length === 0 && <p className="py-6 text-center text-gray-400">{itemMode ? '還沒有商品，按右上角「＋ 新增商品」開始建立。' : '沒有符合的卡片。'}</p>}
                                {list.map((c) => {
                                    const used = isUsed(c)
                                    const isEditing = editing?.id === c.id
                                    return (
                                        <div key={c.id} className="py-2 space-y-2">
                                            <div className="flex items-center gap-2">
                                                <label className="shrink-0 p-1 -m-1 flex items-center cursor-pointer">
                                                    <input
                                                        type="checkbox"
                                                        checked={selected.has(c.id)}
                                                        onChange={() => toggleSelect(c.id)}
                                                        disabled={busy || !canSelect(c)}
                                                        title={used ? usedTitle : undefined}
                                                        aria-label={`選取 ${c.cardNumber}`}
                                                        className="w-5 h-5 disabled:opacity-30"
                                                    />
                                                </label>
                                                <CardImageSlot
                                                    card={c}
                                                    active={images.activeId === c.id}
                                                    busy={!!images.uploading[c.id]}
                                                    onClick={() => images.toggleActive(c)}
                                                    onDropFile={(file) => images.upload(c, file)}
                                                />
                                                <span className="hidden sm:block text-gray-400 w-24 shrink-0 truncate">{c.cardNumber}</span>
                                                <span className="flex-1 min-w-0 space-y-0.5">
                                                    {/* 手機：卡號放在卡名上面，卡名才有整欄的寬度 */}
                                                    <span className="sm:hidden block text-[10px] text-gray-400">{c.cardNumber}</span>
                                                    <span className="block truncate font-bold">
                                                        {cardName(c)}
                                                        {!itemMode && !c.nameZh && <span className="ml-1 font-normal text-[10px] text-amber-600">無中文名</span>}
                                                        {!c.imageUrl && <span className="ml-1 font-normal text-[10px] text-gray-400">無圖</span>}
                                                    </span>
                                                    {c.nameZh && <span className="block truncate text-[10px] text-gray-400">{c.name}</span>}
                                                    {mismatchOf(c) && (
                                                        <span className="block text-[10px] text-amber-700">⚠️ 卡號與卡名不符：{mismatchOf(c)}</span>
                                                    )}
                                                    <span className="flex flex-wrap gap-0.5">
                                                        {c.skus.map((s) => {
                                                            const locked = isSkuLocked(s)
                                                            return (
                                                                <span
                                                                    key={s.id}
                                                                    className={`px-1 rounded text-[11px] ${locked ? 'bg-blue-50 text-blue-700' : 'bg-slate-100 text-slate-600'}`}
                                                                    title={
                                                                        locked
                                                                            ? s.rutenLocked
                                                                                ? '已經在露天上架或有設定上架數量，不能移除'
                                                                                : `已有 ${s.ticketCount} 張訂購紀錄`
                                                                            : undefined
                                                                    }
                                                                >
                                                                    {s.rarity}
                                                                    {locked && '★'}
                                                                </span>
                                                            )
                                                        })}
                                                    </span>
                                                </span>
                                                {!isEditing && (
                                                    <span className="flex flex-col sm:flex-row gap-1.5 shrink-0">
                                                        <button
                                                            onClick={() =>
                                                                setEditing({
                                                                    id: c.id,
                                                                    form: {
                                                                        cardNumber: c.cardNumber,
                                                                        name: c.name,
                                                                        nameZh: c.nameZh ?? '',
                                                                        imageUrl: c.imageUrl ?? '',
                                                                        rarities: c.skus.map((s) => s.rarity),
                                                                        variants:
                                                                            c.skus.length > 0
                                                                                ? c.skus.map((s) => {
                                                                                      const display = isSingleVariant(s.rarity) ? '' : s.rarity
                                                                                      return {
                                                                                          key: `sku-${s.id}`,
                                                                                          skuId: s.id,
                                                                                          originalName: display,
                                                                                          name: display,
                                                                                          locked: isSkuLocked(s),
                                                                                          activeQty: s.activeQty ?? 0,
                                                                                          activeExported: s.activeExported ?? false,
                                                                                      }
                                                                                  })
                                                                                : createEmptyVariantRows(),
                                                                    },
                                                                    initialImageUrl: c.imageUrl ?? '',
                                                                })
                                                            }
                                                            disabled={busy}
                                                            className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-700 font-bold"
                                                        >
                                                            編輯
                                                        </button>
                                                        <button
                                                            onClick={() => handleDelete(c)}
                                                            disabled={busy || used}
                                                            title={used ? usedTitle : undefined}
                                                            className="px-2.5 py-1.5 rounded-lg border border-red-200 bg-red-50 text-red-700 font-bold disabled:opacity-30"
                                                        >
                                                            刪除
                                                        </button>
                                                    </span>
                                                )}
                                            </div>
                                            {/* 周邊被擋住刪除時直接寫原因（手機看不到 title），並給露天導出頁的路 */}
                                            {itemMode && used && !isEditing && (
                                                <p className="text-[11px] text-slate-500 pl-7">
                                                    🔒 這次露天上架已導出，不能刪除。沒上傳到露天的話，到
                                                    <Link href={`/admin/ruten/${encodeURIComponent(code)}`} className="underline font-bold text-sky-700 mx-0.5">
                                                        露天導出頁
                                                    </Link>
                                                    清除導出標記；已在露天上賣的先下架再清除。
                                                </p>
                                            )}
                                            {images.activeId === c.id && (
                                                <CardImageBar
                                                    card={c}
                                                    busy={!!images.uploading[c.id]}
                                                    onPick={() => images.openPicker(c)}
                                                    onRemove={() => images.remove(c)}
                                                    onClose={() => images.toggleActive(c)}
                                                />
                                            )}
                                            {isEditing && editing && (
                                                <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-2">
                                                    {formFields(
                                                        editing.form,
                                                        (form) => setEditing({ ...editing, form }),
                                                        c.skus.filter(isSkuLocked).map((s) => s.rarity),
                                                        c
                                                    )}
                                                    <div className="flex justify-end gap-2">
                                                        <button
                                                            onClick={() => {
                                                                setEditing(null)
                                                                setShowUrlInput(false)
                                                            }}
                                                            disabled={busy}
                                                            className="underline text-gray-500"
                                                        >
                                                            取消
                                                        </button>
                                                        <button
                                                            onClick={handleSave}
                                                            disabled={!canSubmitEdit(editing.form)}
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
                            </fieldset>
                        </>
                    )}
                    {images.fileInput}
                    <input
                        ref={addPhotoInputRef}
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={(e) => {
                            const file = e.target.files?.[0]
                            e.target.value = ''
                            if (!file || !file.type.startsWith('image/')) return
                            clearPendingPhoto()
                            setPendingPhoto({ file, previewUrl: URL.createObjectURL(file) })
                        }}
                    />
                </div>
        </section>
    )
}
