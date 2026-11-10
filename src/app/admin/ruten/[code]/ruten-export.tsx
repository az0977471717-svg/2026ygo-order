'use client'

import { useEffect, useRef, useState } from 'react'
import { cardNameMatches } from '@/lib/display-name'
import Link from 'next/link'
import { useParams } from 'next/navigation'
import { formatPrice } from '@/lib/bill'
import { zipSync } from 'fflate'
import {
    DEFAULT_RUTEN_SETTINGS,
    MAX_RUTEN_PRICE,
    ROUND_UNITS,
    RUTEN_CONDITIONS,
    RUTEN_IMAGE_MAX_BYTES,
    RUTEN_LOCATIONS,
    RUTEN_STOCK_STATUS,
    TITLE_MAX,
    TITLE_VARS,
    buildTitle,
    formulaPrice,
    rutenImageFileName,
    validateRutenSettings,
    type RutenItem,
    type RutenSettings,
} from '@/lib/ruten'
import { compressToJpeg } from '@/lib/image-compress'
import { runPool } from '@/lib/pool'
import AdminHeader, { adminHome } from '@/app/admin/_components/admin-header'
import RutenLookup from '@/app/admin/_components/ruten-lookup'
import LeftoverSaleToggle, { setLeftoverSale } from '@/app/admin/_components/leftover-sale-toggle'
import { sortRarities } from '@/lib/rarity'

// 導出露天批量上架：把剩卡匯出成 ruten_auction_new.csv
// - 開團後：公布配卡後還有剩的卡，數量 = 剩餘張數
// - 不開團、只上露天（卡盒維持準備中）：數量 = 開盒配卡頁填的開出張數；沒有群友價，露天價要個別指定或批次設定
// - 批次設定露天價：依稀有度一次填入露天價（只填進輸入框，按「儲存露天價」才生效）
// - 開出張數還有一鍵預填、沒確認的品項時提醒（張數可能比手上的卡多，上架後會超賣），導出前再確認一次
// - 開團的卡盒：上方有「群內剩卡加購」開關；群內加購還開著時按導出，先選「關閉群內加購再導出」或「兩邊都賣」
// - 露天價 = 個別指定的露天價（存在資料庫），否則用公式從群友價計算
// - 上架設定與公式記在這台裝置的瀏覽器，下次匯出不用重填
// - 匯出預覽上方有固定的搜尋列：輸入卡號後幾碼或卡名，跳到該卡並選取露天價欄
// - 手機輸入時：鍵盤打開期間隱藏底部的導出列；點價格欄後自動捲到不被搜尋列或鍵盤遮住的位置
// - 露天主圖：每個品項可拍照或選圖（瀏覽器縮圖成 JPEG 後直接傳到 R2）；沒有照片只提醒，照樣可以導出（「圖片1」留空，之後到露天補）
// - 導出 = 下載 ruten_auction_new.csv + images.zip（瀏覽器從 R2 抓本次有照片的品項打包，圖片放在 ZIP 最外層）
// - 防止重複刊登：導出過的品項預設不勾選；導出後剩卡張數變了會提醒到露天調整；沒有真的上傳到露天可清除導出標記

const SETTINGS_KEY = 'ruten-export-settings'
const IMAGES_ZIP_NAME = 'images.zip'

function downloadBlob(blob: Blob, filename: string) {
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = filename
    document.body.appendChild(a)
    a.click()
    a.remove()
    // 立刻 revoke 在部分瀏覽器會讓下載失敗，稍後再釋放
    setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

// 從 R2 抓照片打包成 ZIP（JPEG 已壓縮過，ZIP 不再壓縮）；任何一張抓不到就整包失敗，避免 CSV 對不到圖檔
async function buildImagesZip(items: RutenItem[]): Promise<Blob> {
    const files: Record<string, Uint8Array> = {}
    await runPool(items, 4, async (item) => {
        // no-store：避免拿到縮圖顯示時快取、沒有 CORS 標頭的回應
        const res = await fetch(item.rutenImageUrl!, { cache: 'no-store' })
        if (!res.ok) throw new Error(`${item.cardNumber} ${item.rarity} 的照片下載失敗（HTTP ${res.status}）`)
        files[rutenImageFileName(item.skuId)] = new Uint8Array(await res.arrayBuffer())
    })
    const zipped = zipSync(files, { level: 0 })
    return new Blob([zipped.buffer as ArrayBuffer], { type: 'application/zip' })
}

const shortDate = (iso: string) => {
    const d = new Date(iso)
    return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

// direct：不開團、只上露天（準備中的卡盒），數量 = 開出張數
type Preview = {
    box: { code: string; name: string; direct: boolean; leftoverClosedAt: string | null } | null
    items: RutenItem[]
    prefilledCount: number // 開出張數還是預填、沒確認的品項數
    error: string
}

async function loadPreview(code: string): Promise<Preview> {
    try {
        const res = await fetch(`/api/admin/boxes/${encodeURIComponent(code)}/ruten`)
        const data = await res.json()
        return data.success
            ? { box: data.box, items: data.items, prefilledCount: data.prefilledCount ?? 0, error: '' }
            : { box: null, items: [], prefilledCount: 0, error: data.error }
    } catch (e) {
        console.error(e)
        return { box: null, items: [], prefilledCount: 0, error: '載入失敗，請稍後再試' }
    }
}

function readSettings(): RutenSettings {
    try {
        const raw = localStorage.getItem(SETTINGS_KEY)
        return raw ? { ...DEFAULT_RUTEN_SETTINGS, ...JSON.parse(raw) } : DEFAULT_RUTEN_SETTINGS
    } catch {
        return DEFAULT_RUTEN_SETTINGS
    }
}

function saveSettings(s: RutenSettings) {
    try {
        localStorage.setItem(SETTINGS_KEY, JSON.stringify(s))
    } catch {
        // 無痕模式等無法儲存時，只是下次要重填
    }
}

export default function RutenExport() {
    const { code } = useParams<{ code: string }>()
    const [preview, setPreview] = useState<Preview | null>(null)
    const [settings, setSettings] = useState<RutenSettings>(DEFAULT_RUTEN_SETTINGS)
    // 個別露天價的草稿：'' = 清除（改回公式）
    const [drafts, setDrafts] = useState<Record<number, string>>({})
    const [busy, setBusy] = useState(false)
    // 匯出預覽的快速導航
    const [jumpQuery, setJumpQuery] = useState('')
    const [showSuggest, setShowSuggest] = useState(false)
    const [jumpTo, setJumpTo] = useState<{ skuId: number; seq: number } | null>(null)
    const [highlight, setHighlight] = useState<number | null>(null)
    const [headerHeight, setHeaderHeight] = useState(0)
    const jumpSeq = useRef(0)
    const jumpBarRef = useRef<HTMLDivElement>(null)
    // 手機（觸控）上正在輸入：隱藏底部導出列，避免和鍵盤一起蓋住輸入格
    const [typingOnTouch, setTypingOnTouch] = useState(false)
    // 批次設定露天價
    const [showBatch, setShowBatch] = useState(false)
    const [batchRarities, setBatchRarities] = useState<string[]>([])
    const [batchOnlyEmpty, setBatchOnlyEmpty] = useState(true)
    const [batchPrice, setBatchPrice] = useState('')
    // 群內剩卡加購還開著時，導出前的選擇視窗
    const [choiceOpen, setChoiceOpen] = useState(false)
    // 勾選要導出的品項：沒改過的依預設（沒導出過的勾選）
    const [picked, setPicked] = useState<Record<number, boolean>>({})
    // 露天照片：上傳中的品項、共用的選檔輸入框
    const [uploading, setUploading] = useState<Record<number, boolean>>({})
    const fileInputRef = useRef<HTMLInputElement>(null)
    const photoTarget = useRef<RutenItem | null>(null)
    // 上次導出的圖片 ZIP：手機瀏覽器可能擋掉連續的第二個下載，保留讓管理員再下載一次
    const [lastZip, setLastZip] = useState<{ blob: Blob; count: number } | null>(null)
    // LINE 內建瀏覽器不支援下載網頁產生的檔案：可以拍照、設定價格，導出要改用手機瀏覽器或電腦
    // （頁面資料在瀏覽器載入後才顯示，伺服器端算出 false 不會造成畫面不一致）
    const [inLine] = useState(() => typeof navigator !== 'undefined' && /\bLine\//i.test(navigator.userAgent))
    const openInBrowser = () => {
        // openExternalBrowser=1：LINE 會改用手機預設的瀏覽器開啟
        const url = new URL(window.location.href)
        url.searchParams.set('openExternalBrowser', '1')
        window.location.href = url.toString()
    }

    // 讓聚焦的輸入格出現在「固定搜尋列下方、鍵盤上方」：等鍵盤彈出、畫面縮小後再量
    const keepInputVisible = (el: HTMLElement) => {
        setTimeout(() => {
            const rect = el.getBoundingClientRect()
            const header = document.querySelector('header')?.getBoundingClientRect().height ?? 0
            const bar = jumpBarRef.current?.offsetHeight ?? 0
            const minTop = header + bar + 8
            const maxBottom = (window.visualViewport?.height ?? window.innerHeight) - 8
            if (rect.top < minTop) window.scrollBy({ top: rect.top - minTop, behavior: 'smooth' })
            else if (rect.bottom > maxBottom) window.scrollBy({ top: rect.bottom - maxBottom, behavior: 'smooth' })
        }, 300)
    }

    // 量頁首高度，讓搜尋列貼在頁首下方
    useEffect(() => {
        const header = document.querySelector('header')
        if (!header) return
        const measure = () => setHeaderHeight(header.getBoundingClientRect().height)
        measure()
        const ro = new ResizeObserver(measure)
        ro.observe(header)
        return () => ro.disconnect()
    }, [preview])

    // 跳到該卡：捲到搜尋列正下方，選取露天價欄
    useEffect(() => {
        if (!jumpTo) return
        const row = document.getElementById(`ruten-row-${jumpTo.skuId}`)
        const input = document.getElementById(`ruten-price-${jumpTo.skuId}`) as HTMLInputElement | null
        if (!row) return
        const header = document.querySelector('header')?.getBoundingClientRect().height ?? 0
        const bar = jumpBarRef.current?.offsetHeight ?? 0
        window.scrollTo({ top: window.scrollY + row.getBoundingClientRect().top - header - bar - 8, behavior: 'smooth' })
        input?.focus({ preventScroll: true })
        input?.select()
        const timer = setTimeout(() => setHighlight((h) => (h === jumpTo.skuId ? null : h)), 2000)
        return () => clearTimeout(timer)
    }, [jumpTo])

    useEffect(() => {
        let ignore = false
        const saved = readSettings()
        loadPreview(code).then((p) => {
            if (ignore) return
            setSettings(saved)
            setPreview(p)
        })
        return () => {
            ignore = true
        }
    }, [code])

    const update = (patch: Partial<RutenSettings>) => setSettings((prev) => ({ ...prev, ...patch }))

    const items = preview?.items ?? []
    const invalid = validateRutenSettings(settings)
    // 公式設定有誤時先不算公式價，避免顯示錯誤的數字
    const formulaOf = (i: RutenItem) => (invalid ? null : formulaPrice(i.groupPrice, settings))
    const overrideValue = (i: RutenItem) => drafts[i.skuId] ?? (i.rutenPrice === null ? '' : String(i.rutenPrice))
    const draftError = Object.values(drafts).some((v) => {
        if (v === '') return false
        const n = Number(v)
        return !Number.isInteger(n) || n < 0 || n > MAX_RUTEN_PRICE
    })
    const finalOf = (i: RutenItem) => {
        const v = overrideValue(i)
        return v !== '' ? Number(v) : formulaOf(i)
    }
    // 可以導出：還有剩卡、有價格（剩卡為 0 的是導出過、現在賣完的品項，只顯示提醒）
    const canExport = (i: RutenItem) => i.qty > 0 && finalOf(i) !== null
    const exportable = items.filter(canExport)
    const isPicked = (i: RutenItem) => canExport(i) && (picked[i.skuId] ?? !i.exportedAt)
    const selected = exportable.filter(isPicked)
    const totalQty = selected.reduce((sum, i) => sum + i.qty, 0)
    const missingPhotos = selected.filter((i) => !i.rutenImageUrl).length
    // 導出後剩卡張數變了（退卡、群內又買走等），要到露天手動調整數量
    const qtyChanged = items.filter((i) => i.exportedAt && i.exportedQty !== null && i.exportedQty !== i.qty)
    const exportedCount = items.filter((i) => i.exportedAt).length
    const dirty = Object.keys(drafts).length > 0
    const anyUploading = Object.values(uploading).some(Boolean)

    const setItem = (skuId: number, patch: Partial<RutenItem>) =>
        setPreview((p) => (p ? { ...p, items: p.items.map((i) => (i.skuId === skuId ? { ...i, ...patch } : i)) } : p))

    // 拍照或選圖：縮圖成 JPEG → 申請短效網址 → 直接傳到 R2 → 存入品項
    const openPhotoPicker = (i: RutenItem) => {
        photoTarget.current = i
        fileInputRef.current?.click()
    }
    const uploadPhoto = async (item: RutenItem, file: File) => {
        setUploading((u) => ({ ...u, [item.skuId]: true }))
        try {
            const jpeg = await compressToJpeg(file, RUTEN_IMAGE_MAX_BYTES)
            const api = `/api/admin/skus/${item.skuId}/ruten-image`
            const sign = await fetch(api, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ size: jpeg.size }),
            }).then((r) => r.json())
            if (!sign.success) throw new Error(sign.error)
            const put = await fetch(sign.uploadUrl, { method: 'PUT', headers: { 'Content-Type': sign.contentType }, body: jpeg })
            if (!put.ok) throw new Error(`上傳到圖片空間失敗（HTTP ${put.status}）`)
            const saved = await fetch(api, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ imageUrl: sign.imageUrl }),
            }).then((r) => r.json())
            if (!saved.success) throw new Error(saved.error)
            setItem(item.skuId, { rutenImageUrl: saved.imageUrl })
        } catch (e) {
            console.error(e)
            alert(`${item.cardNumber} ${item.rarity} 照片上傳失敗：${e instanceof Error ? e.message : '請確認網路狀態'}`)
        } finally {
            setUploading((u) => ({ ...u, [item.skuId]: false }))
        }
    }
    const removePhoto = async (item: RutenItem) => {
        if (!confirm(`移除 ${item.cardNumber} ${item.rarity} 的照片？`)) return
        setUploading((u) => ({ ...u, [item.skuId]: true }))
        try {
            const data = await fetch(`/api/admin/skus/${item.skuId}/ruten-image`, { method: 'DELETE' }).then((r) => r.json())
            if (!data.success) throw new Error(data.error)
            setItem(item.skuId, { rutenImageUrl: null })
        } catch (e) {
            console.error(e)
            alert(`移除失敗：${e instanceof Error ? e.message : '請確認網路狀態'}`)
        } finally {
            setUploading((u) => ({ ...u, [item.skuId]: false }))
        }
    }

    // 導出紀錄的調整（PATCH）：清除導出標記，或記下已在露天調整數量
    const patchExported = async (body: Record<string, number[]>, failLabel: string) => {
        setBusy(true)
        try {
            const data = await fetch(`/api/admin/boxes/${encodeURIComponent(code)}/ruten`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(body),
            }).then((r) => r.json())
            if (!data.success) throw new Error(data.error)
            setPreview(await loadPreview(code))
            return true
        } catch (e) {
            console.error(e)
            alert(`${failLabel}：${e instanceof Error ? e.message : '請確認網路狀態'}`)
            return false
        } finally {
            setBusy(false)
        }
    }

    // 清除導出標記：下載後沒有真的上傳到露天時使用，品項會回到「未導出」
    const clearExported = async (targets: RutenItem[]) => {
        if (targets.length === 0) return
        const label = targets.length === 1 ? `${targets[0].cardNumber} ${targets[0].rarity}` : `${targets.length} 個品項`
        if (!confirm(`清除 ${label} 的導出標記？\n\n只有在下載後「沒有」上傳到露天時才清除；已經上架的再導出一次會在露天重複刊登。`)) return
        if (await patchExported({ clearExported: targets.map((i) => i.skuId) }, '清除失敗')) {
            setPicked((p) => {
                const next = { ...p }
                for (const i of targets) delete next[i.skuId]
                return next
            })
        }
    }

    // 已在露天把數量改成目前剩卡張數：導出紀錄的張數更新為目前張數，提醒消失
    const markQtyAdjusted = (targets: RutenItem[]) =>
        patchExported({ qtyAdjusted: targets.map((i) => i.skuId) }, '更新失敗')

    // 批次設定露天價：選稀有度 → 只填還沒個別指定的（或覆蓋）→ 填進輸入框，按「儲存露天價」才生效
    const rarities = sortRarities([...new Set(items.map((i) => i.rarity))], (r) => r)
    const batchTargets = items.filter((i) => batchRarities.includes(i.rarity) && (!batchOnlyEmpty || overrideValue(i) === ''))
    const batchPriceNum = Number(batchPrice)
    const batchPriceValid =
        batchPrice.trim() !== '' && Number.isInteger(batchPriceNum) && batchPriceNum >= 0 && batchPriceNum <= MAX_RUTEN_PRICE
    const toggleBatchRarity = (rarity: string) =>
        setBatchRarities((prev) => (prev.includes(rarity) ? prev.filter((r) => r !== rarity) : [...prev, rarity]))
    const applyBatch = () => {
        if (!batchPriceValid || batchTargets.length === 0) return
        const value = String(batchPriceNum)
        setDrafts((prev) => ({ ...prev, ...Object.fromEntries(batchTargets.map((i) => [i.skuId, value])) }))
    }

    // 儲存個別露天價；成功回傳 true
    const saveOverrides = async () => {
        const changed = Object.entries(drafts).map(([skuId, v]) => ({
            skuId: Number(skuId),
            rutenPrice: v === '' ? null : Number(v),
        }))
        if (changed.length === 0) return true
        const res = await fetch(`/api/admin/boxes/${encodeURIComponent(code)}/ruten`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ items: changed }),
        })
        const data = await res.json()
        if (!data.success) {
            alert('露天價儲存失敗: ' + data.error)
            return false
        }
        setDrafts({})
        setPreview(await loadPreview(code))
        return true
    }

    const handleSaveOverrides = async () => {
        setBusy(true)
        try {
            await saveOverrides()
        } catch (e) {
            console.error(e)
            alert('儲存請求失敗，請確認網路狀態')
        } finally {
            setBusy(false)
        }
    }

    // 按「導出」：檢查 → 預填提醒 → 開團且群內加購還開著時先選擇 → 導出
    const handleExportClick = () => {
        if (invalid) {
            alert(invalid)
            return
        }
        if (draftError) {
            alert('有露天價格式錯誤，請修正後再匯出')
            return
        }
        if (anyUploading) {
            alert('還有照片上傳中，請等上傳完成再導出')
            return
        }
        if (selected.length === 0) {
            alert('請勾選要導出的品項')
            return
        }
        if (
            missingPhotos > 0 &&
            !confirm(`📷 勾選的品項中有 ${missingPhotos} 項沒有照片，露天的「圖片1」會留空，上架後可到露天後台補圖。\n\n確定導出？`)
        ) {
            return
        }
        if (
            preview &&
            preview.prefilledCount > 0 &&
            !confirm(
                `⚠️ 還有 ${preview.prefilledCount} 項的開出張數是預填的、沒有確認過，上架張數可能比手上的卡多（買家下單後會沒貨）。\n\n確定照目前的張數導出？`
            )
        ) {
            return
        }
        if (preview?.box && !preview.box.direct && !preview.box.leftoverClosedAt) {
            setChoiceOpen(true)
            return
        }
        handleExport()
    }

    // 選擇視窗：關閉群內加購再導出（剩卡只在露天賣）
    const closeAndExport = async () => {
        setChoiceOpen(false)
        setBusy(true)
        const ok = await setLeftoverSale(code, false)
        if (ok) setPreview(await loadPreview(code))
        setBusy(false)
        if (ok) await handleExport()
    }

    const handleExport = async () => {
        saveSettings(settings)
        setBusy(true)
        // 伺服器已產生 CSV 並記為已導出：之後出錯也不能顯示「匯出失敗」，否則管理員可能再導一次
        let serverExported = false
        try {
            // 有改過但還沒存的露天價先存，匯出才會用到
            if (!(await saveOverrides())) return
            const skuIds = selected.map((i) => i.skuId)
            // 先打包照片：有照片抓不到就停在這裡，還沒產生 CSV、也不會記為已導出
            const withPhoto = selected.filter((i) => i.rutenImageUrl)
            let zip: Blob | null = null
            if (withPhoto.length > 0) {
                try {
                    zip = await buildImagesZip(withPhoto)
                } catch (e) {
                    console.error(e)
                    alert(`照片打包失敗，這次沒有導出：${e instanceof Error ? e.message : '請確認網路狀態'}\n\n可重新上傳該張照片或移除後再導出。`)
                    return
                }
            }

            const res = await fetch(`/api/admin/boxes/${encodeURIComponent(code)}/ruten`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                // photoSkuIds：ZIP 裡有照片的品項，CSV「圖片1」只替這些品項填檔名（頁面資料較舊時，CSV 才不會寫到 ZIP 沒有的圖檔）
                body: JSON.stringify({ ...settings, skuIds, photoSkuIds: withPhoto.map((i) => i.skuId) }),
            })
            if (!res.ok) {
                const data = await res.json().catch(() => ({ error: '匯出失敗' }))
                alert('匯出失敗: ' + data.error)
                return
            }
            serverExported = true
            downloadBlob(await res.blob(), 'ruten_auction_new.csv') // 露天規定的檔名
            if (zip) {
                downloadBlob(zip, IMAGES_ZIP_NAME)
                setLastZip({ blob: zip, count: withPhoto.length })
            } else {
                setLastZip(null)
            }

            const rows = Number(res.headers.get('X-Ruten-Rows') ?? 0)
            const replaced = Number(res.headers.get('X-Ruten-Replaced') ?? 0)
            alert(
                `已下載 ${rows} 項：ruten_auction_new.csv${zip ? ` + ${IMAGES_ZIP_NAME}（${withPhoto.length} 張照片）` : '（沒有照片）'}\n` +
                    `到露天「批量新登商品」分別選擇 CSV${zip ? ' 和 ZIP' : ''} 上傳。` +
                    (zip ? '\n沒看到 ZIP 下載的話，按頁面下方的「再下載圖片 ZIP」。' : '') +
                    (replaced > 0
                        ? `\n\n⚠️ 有 ${replaced} 列含有 Big5 無法表示的字（例如表情符號、部分日文），已變成「?」。可以改用 UTF-8 編碼，清除導出標記後再匯出一次，或調整範本。`
                        : '')
            )

            // 導出的品項已記為已導出：重新載入，勾選回到預設（沒導出過的才勾）
            // 這裡失敗不代表導出失敗（檔案已下載、伺服器已記錄），不能讓管理員以為沒導出而再導一次
            setPicked({})
            const fresh = await loadPreview(code)
            if (fresh.error) {
                alert('檔案已下載、品項已記為已導出，但畫面更新失敗。請重新整理頁面，不要再導出一次（會在露天重複刊登）。')
            } else {
                setPreview(fresh)
            }
        } catch (e) {
            console.error(e)
            alert(
                serverExported
                    ? '品項已記為已導出，但下載檔案時發生錯誤。請重新整理頁面，若沒有拿到檔案，清除這些品項的導出標記後再導出。'
                    : '匯出請求失敗，請確認網路狀態'
            )
        } finally {
            setBusy(false)
        }
    }

    if (!preview) return <div className="p-8 text-center text-gray-500">載入剩卡中...</div>

    if (preview.error || !preview.box) {
        return (
            <main className="min-h-screen bg-gray-100 text-gray-800">
                <AdminHeader title="🛒 導出露天批量上架工具" backHref={adminHome(code)} />
                <p className="p-8 text-center text-gray-500">{preview.error || '找不到此卡盒'}</p>
            </main>
        )
    }

    // 依符合程度排序：卡號完全相同 → 卡號結尾相同（例：015）→ 卡號包含 → 卡名包含
    const rankItems = (query: string) => {
        const kw = query.trim().toLowerCase()
        if (!kw) return []
        const num = (i: RutenItem) => i.cardNumber.toLowerCase()
        const seen = new Set<number>()
        return [
            items.filter((i) => num(i) === kw),
            items.filter((i) => num(i).endsWith(kw)),
            items.filter((i) => num(i).includes(kw)),
            items.filter((i) => cardNameMatches(i, kw)),
        ]
            .flat()
            .filter((i) => !seen.has(i.skuId) && seen.add(i.skuId))
    }
    const suggestions = rankItems(jumpQuery).slice(0, 5)
    const jumpToItem = (i: RutenItem) => {
        setShowSuggest(false)
        setHighlight(i.skuId)
        jumpSeq.current += 1
        setJumpTo({ skuId: i.skuId, seq: jumpSeq.current })
    }

    const field = 'w-full text-sm border rounded-lg px-2 py-1.5 bg-gray-50'
    const footerMessage = invalid
        ? invalid
        : draftError
          ? '有露天價格式錯誤'
          : `勾選 ${selected.length} 項・${totalQty} 張${missingPhotos > 0 ? `・${missingPhotos} 項沒照片` : ''}${
                dirty ? `・${Object.keys(drafts).length} 項露天價未儲存` : ''
            }`

    return (
        <main className={`min-h-screen bg-gray-100 text-gray-800 ${lastZip ? 'pb-36' : 'pb-28'}`}>
            <AdminHeader
                title="🛒 導出露天批量上架工具"
                subtitle={`${preview.box.code}・${preview.box.direct ? '不開團' : '剩卡'} ${items.filter((i) => i.qty > 0).length} 項`}
                backHref={adminHome(code)}
            />

            <div className="max-w-2xl mx-auto p-4 space-y-4">
                {inLine && (
                    <div className="bg-rose-50 border border-rose-300 text-rose-900 text-xs p-3 rounded-lg space-y-2">
                        <p>
                            ⚠️ <strong>LINE 內建瀏覽器無法下載檔案。</strong>拍照、勾選和設定價格可以在這裡做，
                            導出請改用手機瀏覽器開啟，或用電腦（上傳 CSV 和 ZIP 到露天也比較方便）。
                        </p>
                        <button onClick={openInBrowser} className="w-full bg-rose-600 text-white py-2 rounded-lg font-bold text-sm">
                            用手機瀏覽器開啟這頁
                        </button>
                        <p className="text-[11px] text-rose-700">
                            手機瀏覽器的登入和 LINE 分開，第一次開啟要再用 LINE 登入一次，登入後回到首頁，再進入這個卡盒的露天導出。
                        </p>
                    </div>
                )}
                {preview.box.direct ? (
                    <div className="bg-sky-50 border border-sky-200 text-sky-900 text-xs p-3 rounded-lg space-y-1">
                        <p>
                            這盒<strong>沒有開團</strong>（準備中，群友看不到），數量 = 開盒配卡頁填的開出張數。
                            {items.length === 0 && ' 目前還沒有填開出張數的品項。'}
                        </p>
                        <p>沒有群友價，露天價請在下方逐張填寫，或用「批次設定露天價」依稀有度一次填入。</p>
                        <Link href={`/admin/opening/${encodeURIComponent(preview.box.code)}`} className="inline-block underline font-bold">
                            🎴 到開盒配卡填開出張數 →
                        </Link>
                    </div>
                ) : (
                    <p className="text-xs text-gray-500">
                        匯出公布配卡後還有剩的卡，數量為剩餘張數。露天價和群友價分開：可在下方個別指定，沒指定的依「露天價公式」從群友價計算。
                    </p>
                )}
                {/* 開團的卡盒：群內剩卡加購開關（剩卡轉露天時關閉，避免兩邊重複賣出） */}
                {!preview.box.direct && (
                    <LeftoverSaleToggle
                        code={preview.box.code}
                        closedAt={preview.box.leftoverClosedAt}
                        onChange={async () => setPreview(await loadPreview(code))}
                    />
                )}
                {preview.prefilledCount > 0 && (
                    <div className="bg-amber-50 border border-amber-300 text-amber-900 text-xs p-3 rounded-lg space-y-1">
                        <p>
                            ⚠️ 還有 <strong>{preview.prefilledCount}</strong> 項的開出張數是<strong>預填的、沒有確認過</strong>，
                            張數可能比手上的卡多，上架後買家下單會沒貨。
                        </p>
                        <Link href={`/admin/opening/${encodeURIComponent(preview.box.code)}`} className="inline-block underline font-bold">
                            🎴 到開盒配卡核對（黃色的列）→
                        </Link>
                    </div>
                )}
                <p className="text-xs text-gray-500">
                    導出會下載 <code>ruten_auction_new.csv</code> 和 <code>{IMAGES_ZIP_NAME}</code>（有照片的品項），在露天「批量新登商品」分別選擇 CSV 和 ZIP 上傳。
                    第一次使用建議先勾 2～3 項試匯入，確認照片有帶進去。
                </p>
                {qtyChanged.length > 0 && (
                    <div className="bg-amber-50 border border-amber-300 text-amber-900 text-xs p-3 rounded-lg space-y-1">
                        <p>
                            ⚠️ 有 <strong>{qtyChanged.length}</strong> 項導出後剩卡張數變了，請到露天後台調整數量（不要重新導出，會重複刊登）：
                        </p>
                        <ul className="space-y-0.5">
                            {qtyChanged.map((i) => (
                                <li key={i.skuId} className="flex items-center gap-2">
                                    <span className="flex-1">
                                        {i.cardNumber} {i.rarity}：露天 {i.exportedQty} 張 → 目前剩 <strong>{i.qty}</strong> 張
                                    </span>
                                    <button
                                        onClick={() => markQtyAdjusted([i])}
                                        disabled={busy}
                                        className="shrink-0 underline font-bold disabled:opacity-40"
                                    >
                                        已在露天改好
                                    </button>
                                </li>
                            ))}
                        </ul>
                        {qtyChanged.length > 1 && (
                            <button onClick={() => markQtyAdjusted(qtyChanged)} disabled={busy} className="underline font-bold disabled:opacity-40">
                                全部已在露天改好
                            </button>
                        )}
                    </div>
                )}


                {/* 露天價公式 */}
                <section className="bg-white p-4 rounded-xl shadow-sm border border-slate-200 space-y-3">
                    <h2 className="font-bold text-sm text-slate-700">💲 露天價公式</h2>
                    <p className="text-[11px] text-gray-500">
                        露天價 = 群友價 × 倍率 + 加價，再無條件進位到取整單位，且不低於最低價。可把露天手續費、包材與運費成本算進來。
                    </p>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs text-gray-600">
                        <label className="space-y-1">
                            <span>倍率</span>
                            <input
                                value={settings.priceRate}
                                onChange={(e) => update({ priceRate: e.target.value })}
                                inputMode="decimal"
                                className={field}
                            />
                        </label>
                        <label className="space-y-1">
                            <span>加價（元）</span>
                            <input
                                value={settings.priceAdd}
                                onChange={(e) => update({ priceAdd: e.target.value })}
                                inputMode="numeric"
                                className={field}
                            />
                        </label>
                        <label className="space-y-1">
                            <span>取整單位</span>
                            <select value={settings.roundTo} onChange={(e) => update({ roundTo: e.target.value })} className={field}>
                                {ROUND_UNITS.map((u) => (
                                    <option key={u} value={u}>
                                        {u === '1' ? '個位（不取整）' : `${u} 元`}
                                    </option>
                                ))}
                            </select>
                        </label>
                        <label className="space-y-1">
                            <span>最低價（元）</span>
                            <input
                                value={settings.minPrice}
                                onChange={(e) => update({ minPrice: e.target.value })}
                                inputMode="numeric"
                                className={field}
                            />
                        </label>
                    </div>
                </section>

                {/* 上架設定 */}
                <section className="bg-white p-4 rounded-xl shadow-sm border border-slate-200 space-y-3">
                    <h2 className="font-bold text-sm text-slate-700">⚙️ 上架設定</h2>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs text-gray-600">
                        <label className="space-y-1">
                            <span>
                                露天類別編號 <span className="text-red-600">*</span>
                            </span>
                            <input
                                value={settings.category}
                                onChange={(e) => update({ category: e.target.value })}
                                inputMode="numeric"
                                placeholder="例：00220002000400040003"
                                className={field}
                            />
                        </label>
                        <label className="space-y-1">
                            <span>自訂賣場分類編號</span>
                            <input
                                value={settings.storeCategory}
                                onChange={(e) => update({ storeCategory: e.target.value })}
                                inputMode="numeric"
                                placeholder="選填"
                                className={field}
                            />
                        </label>
                        <label className="space-y-1">
                            <span>物品所在地</span>
                            <select value={settings.location} onChange={(e) => update({ location: e.target.value })} className={field}>
                                <option value="">（不填）</option>
                                {RUTEN_LOCATIONS.map((l) => (
                                    <option key={l} value={l}>
                                        {l}
                                    </option>
                                ))}
                            </select>
                        </label>
                        <label className="space-y-1">
                            <span>物品新舊</span>
                            <select value={settings.condition} onChange={(e) => update({ condition: e.target.value })} className={field}>
                                {RUTEN_CONDITIONS.map((c) => (
                                    <option key={c} value={c}>
                                        {c}
                                    </option>
                                ))}
                            </select>
                        </label>
                        <label className="space-y-1">
                            <span>備貨狀態</span>
                            <select value={settings.stockStatus} onChange={(e) => update({ stockStatus: e.target.value })} className={field}>
                                {Object.entries(RUTEN_STOCK_STATUS).map(([v, label]) => (
                                    <option key={v} value={v}>
                                        {label}
                                    </option>
                                ))}
                            </select>
                        </label>
                        <label className="space-y-1">
                            <span>檔案編碼</span>
                            <select
                                value={settings.encoding}
                                onChange={(e) => update({ encoding: e.target.value as RutenSettings['encoding'] })}
                                className={field}
                            >
                                <option value="big5">Big5（同 Excel 另存 CSV，建議）</option>
                                <option value="utf8">UTF-8</option>
                            </select>
                        </label>
                    </div>
                    <label className="block space-y-1 text-xs text-gray-600">
                        <span>
                            物品名稱範本（限 {TITLE_MAX} 字，超過會截斷）・可用 {TITLE_VARS.join(' ')}
                        </span>
                        <input value={settings.titleTemplate} onChange={(e) => update({ titleTemplate: e.target.value })} className={field} />
                    </label>
                    <label className="block space-y-1 text-xs text-gray-600">
                        <span>
                            物品說明（選填，可用 HTML）・可用 {TITLE_VARS.join(' ')}，每項帶入自己的資料
                            <span className="block text-[10px] text-gray-400">
                                露天禁止大量用相同圖文刊登不同商品，建議放入卡號、卡名等變數，讓每項說明不同。
                            </span>
                        </span>
                        <textarea
                            rows={3}
                            value={settings.description}
                            onChange={(e) => update({ description: e.target.value })}
                            className={field}
                        />
                    </label>
                </section>

                {/* 預覽與個別露天價 */}
                <section
                    className="bg-white rounded-xl shadow-sm border border-slate-200"
                    onFocus={(e) => {
                        if (e.target instanceof HTMLInputElement && window.matchMedia('(pointer: coarse)').matches) {
                            setTypingOnTouch(true)
                        }
                    }}
                    onBlur={() => setTypingOnTouch(false)}
                >
                    <div className="flex items-center justify-between px-4 pt-4 pb-2">
                        <h2 className="font-bold text-sm text-slate-700">
                            👀 匯出預覽（勾選 {selected.length} / {exportable.length} 項）
                        </h2>
                        {dirty && (
                            <button
                                onClick={handleSaveOverrides}
                                disabled={busy || draftError}
                                className="text-xs bg-slate-800 text-white px-3 py-1 rounded font-bold disabled:opacity-40"
                            >
                                💾 儲存露天價
                            </button>
                        )}
                    </div>
                    <p className="px-4 pb-2 text-[10px] text-gray-400">
                        露天價欄位留空 = 依公式計算（灰字為公式價）；填入數字 = 個別指定，會存起來下次沿用。沒有價格的剩卡會變淡、不會匯出。
                        <br />
                        📷 點左側方格拍照或選圖，作為露天主圖（每個稀有度一張實卡照片）。導出過的品項預設不勾選，避免在露天重複刊登。
                    </p>
                    {exportable.length > 0 && (
                        <div className="flex flex-wrap gap-x-3 gap-y-1 px-4 pb-2 text-[11px]">
                            <button
                                onClick={() => setPicked(Object.fromEntries(exportable.map((i) => [i.skuId, !i.exportedAt])))}
                                className="underline text-slate-600"
                            >
                                只勾沒導出過的
                            </button>
                            <button
                                onClick={() => setPicked(Object.fromEntries(exportable.map((i) => [i.skuId, false])))}
                                className="underline text-slate-600"
                            >
                                全部不勾
                            </button>
                            {exportedCount > 0 && (
                                <button
                                    onClick={() => clearExported(items.filter((i) => i.exportedAt))}
                                    disabled={busy}
                                    className="underline text-gray-400 disabled:opacity-40"
                                >
                                    清除全部導出標記（{exportedCount}）
                                </button>
                            )}
                        </div>
                    )}

                    {/* 批次設定露天價（可收合） */}
                    {items.length > 0 && (
                        <div className="mx-4 mb-3 border rounded-lg">
                            <button
                                onClick={() => setShowBatch((v) => !v)}
                                aria-expanded={showBatch}
                                className="w-full flex justify-between px-3 py-2 text-xs font-bold text-slate-700"
                            >
                                <span>⚡ 批次設定露天價</span>
                                <span className="font-normal text-gray-400">{showBatch ? '收合 ▲' : '展開 ▼'}</span>
                            </button>
                            {showBatch && (
                                <div className="space-y-2 px-3 pb-3">
                                    <div className="flex flex-wrap gap-1.5">
                                        {rarities.map((rarity) => {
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
                                            只填還沒指定的
                                        </label>
                                        <label className="flex items-center gap-1">
                                            <input type="radio" checked={!batchOnlyEmpty} onChange={() => setBatchOnlyEmpty(false)} />
                                            覆蓋已指定的
                                        </label>
                                    </div>
                                    <div className="flex items-center gap-2">
                                        <span className="text-gray-400 text-sm">$</span>
                                        <input
                                            type="number"
                                            inputMode="numeric"
                                            min={0}
                                            max={MAX_RUTEN_PRICE}
                                            value={batchPrice}
                                            onChange={(e) => setBatchPrice(e.target.value)}
                                            placeholder="露天價"
                                            aria-label="批次設定的露天價"
                                            className="w-28 text-right text-sm border rounded-lg px-2 py-1.5 bg-gray-50"
                                        />
                                        <button
                                            onClick={applyBatch}
                                            disabled={!batchPriceValid || batchTargets.length === 0}
                                            className="flex-1 bg-slate-800 text-white py-2 rounded-lg font-bold text-xs disabled:opacity-40"
                                        >
                                            {batchRarities.length === 0 ? '請先選稀有度' : `套用到 ${batchTargets.length} 個品項`}
                                        </button>
                                    </div>
                                    <p className="text-[10px] text-gray-400">
                                        套用後只是填進下方的露天價欄（黃色），可再逐項調整，按「💾 儲存露天價」或導出時才會存起來。
                                    </p>
                                </div>
                            )}
                        </div>
                    )}
                    {items.length > 0 && (
                        <div ref={jumpBarRef} className="sticky z-[5] bg-white border-y px-4 py-2 space-y-2" style={{ top: headerHeight }}>
                            <input
                                value={jumpQuery}
                                onChange={(e) => {
                                    setJumpQuery(e.target.value)
                                    setShowSuggest(true)
                                }}
                                onFocus={() => jumpQuery.trim() && setShowSuggest(true)}
                                onKeyDown={(e) => {
                                    if (e.key === 'Enter' && suggestions[0]) jumpToItem(suggestions[0])
                                    if (e.key === 'Escape') setShowSuggest(false)
                                }}
                                placeholder="跳到卡號（例：015）或卡名"
                                aria-label="輸入卡號或卡名跳到該卡"
                                enterKeyHint="go"
                                className="w-full text-sm border rounded-lg px-3 py-1.5 bg-gray-50"
                            />
                            {showSuggest && jumpQuery.trim() && (
                                <div className="border rounded-lg divide-y text-xs">
                                    {suggestions.length === 0 ? (
                                        <p className="px-3 py-2 text-gray-400">找不到符合的剩卡</p>
                                    ) : (
                                        suggestions.map((i) => (
                                            <button
                                                key={i.skuId}
                                                onClick={() => jumpToItem(i)}
                                                className="w-full flex items-center gap-2 px-3 py-2 text-left hover:bg-slate-50"
                                            >
                                                <span className="text-gray-400 w-24 shrink-0 truncate">{i.cardNumber}</span>
                                                <span className="shrink-0 bg-slate-100 px-1.5 rounded">{i.rarity}</span>
                                                <span className="flex-1 min-w-0 truncate font-bold">{i.name}</span>
                                                <span className="shrink-0 text-gray-500">× {i.qty}</span>
                                            </button>
                                        ))
                                    )}
                                </div>
                            )}
                        </div>
                    )}
                    {items.length === 0 ? (
                        <p className="text-xs text-gray-400 text-center py-6">
                            {preview.box.direct ? '還沒有填開出張數的品項，請先到開盒配卡填寫。' : '目前沒有剩卡。'}
                        </p>
                    ) : (
                        <div className="divide-y divide-gray-100 text-xs">
                            {items.map((i) => {
                                const title = buildTitle(settings.titleTemplate, i)
                                const formula = formulaOf(i)
                                const value = overrideValue(i)
                                const changed = drafts[i.skuId] !== undefined
                                const exportOk = canExport(i)
                                const isUploading = !!uploading[i.skuId]
                                return (
                                    <div
                                        key={i.skuId}
                                        id={`ruten-row-${i.skuId}`}
                                        className={`flex items-center gap-2 px-4 py-2 transition-colors ${!exportOk ? 'opacity-50' : ''} ${
                                            highlight === i.skuId ? 'bg-yellow-100' : ''
                                        }`}
                                    >
                                        <input
                                            type="checkbox"
                                            checked={isPicked(i)}
                                            disabled={!exportOk}
                                            onChange={(e) => setPicked((p) => ({ ...p, [i.skuId]: e.target.checked }))}
                                            aria-label={`導出 ${i.cardNumber} ${i.rarity}`}
                                            className="shrink-0 w-4 h-4"
                                        />
                                        {/* 露天主圖：沒有照片點方格拍照／選圖；有照片點縮圖更換，右上角 ✕ 移除 */}
                                        <span className="relative shrink-0 w-10 h-10">
                                            <button
                                                onClick={() => openPhotoPicker(i)}
                                                disabled={isUploading}
                                                aria-label={`${i.cardNumber} ${i.rarity} ${i.rutenImageUrl ? '更換照片' : '拍照或選圖'}`}
                                                className={`w-10 h-10 rounded-md overflow-hidden flex items-center justify-center text-base ${
                                                    i.rutenImageUrl ? 'border border-slate-200' : 'border border-dashed border-amber-400 bg-amber-50'
                                                }`}
                                            >
                                                {isUploading ? (
                                                    <span className="text-[9px] text-gray-500">上傳中</span>
                                                ) : i.rutenImageUrl ? (
                                                    // eslint-disable-next-line @next/next/no-img-element
                                                    <img src={i.rutenImageUrl} alt="" loading="lazy" decoding="async" className="w-full h-full object-cover" />
                                                ) : (
                                                    '📷'
                                                )}
                                            </button>
                                            {i.rutenImageUrl && !isUploading && (
                                                <button
                                                    onClick={() => removePhoto(i)}
                                                    aria-label={`移除 ${i.cardNumber} ${i.rarity} 的照片`}
                                                    className="absolute -top-1.5 -right-1.5 w-4 h-4 rounded-full bg-slate-700 text-white text-[9px] leading-4"
                                                >
                                                    ✕
                                                </button>
                                            )}
                                        </span>
                                        <span className="flex-1 min-w-0">
                                            {/* 標題完整顯示：單行、太長時左右滑動（不截成 ...） */}
                                            <span className="block scroll-line font-bold">{title || '（名稱為空）'}</span>
                                            <span className="flex items-center gap-1.5 text-[10px] text-gray-400">
                                                <span className="flex-1 min-w-0 scroll-line">
                                                    群友價 {i.groupPrice === null ? '未定價' : formatPrice(i.groupPrice)}・料號 {i.cardNumber}-{i.rarity}
                                                    {!i.rutenImageUrl && i.qty > 0 && <span className="text-amber-600">・沒有照片</span>}
                                                </span>
                                                {/* 到露天查價（新分頁）、複製卡號 */}
                                                <RutenLookup cardNumber={i.cardNumber} />
                                            </span>
                                            {i.exportedAt && (
                                                <span className="flex items-center gap-1.5 text-[10px] text-sky-700">
                                                    <span>
                                                        已導出 {shortDate(i.exportedAt)}・{i.exportedQty ?? '?'} 張
                                                        {i.exportedQty !== i.qty && <span className="text-amber-700">（目前剩 {i.qty} 張）</span>}
                                                    </span>
                                                    <button
                                                        onClick={() => clearExported([i])}
                                                        disabled={busy}
                                                        className="underline text-gray-400 disabled:opacity-40"
                                                    >
                                                        清除
                                                    </button>
                                                </span>
                                            )}
                                        </span>
                                        <span className="shrink-0 text-gray-400">$</span>
                                        <input
                                            type="number"
                                            inputMode="numeric"
                                            min={0}
                                            max={MAX_RUTEN_PRICE}
                                            value={value}
                                            onChange={(e) => setDrafts((prev) => ({ ...prev, [i.skuId]: e.target.value }))}
                                            placeholder={formula === null ? '無價格' : String(formula)}
                                            id={`ruten-price-${i.skuId}`}
                                            onFocus={(e) => keepInputVisible(e.currentTarget)}
                                            aria-label={`${i.cardNumber} ${i.rarity} 露天價`}
                                            className={`w-24 shrink-0 text-right border rounded-lg px-2 py-1 ${
                                                changed ? 'bg-amber-50 border-amber-300' : value !== '' ? 'bg-orange-50 border-orange-200' : 'bg-gray-50'
                                            }`}
                                        />
                                        <span className="shrink-0 w-12 text-right font-bold">× {i.qty}</span>
                                    </div>
                                )
                            })}
                        </div>
                    )}
                </section>
            </div>

            {/* 底部：導出按鈕（手機輸入時先隱藏，收起鍵盤後出現） */}
            <div className={`fixed bottom-0 inset-x-0 bg-white border-t shadow-lg p-3 ${typingOnTouch ? 'hidden' : ''}`}>
                {lastZip && (
                    <div className="max-w-2xl mx-auto mb-2 flex items-center gap-2 text-[11px] text-gray-500">
                        <span className="flex-1">剛才導出的圖片 ZIP（{lastZip.count} 張）沒下載到？</span>
                        <button onClick={() => downloadBlob(lastZip.blob, IMAGES_ZIP_NAME)} className="underline font-bold text-slate-700">
                            再下載圖片 ZIP
                        </button>
                    </div>
                )}
                <div className="max-w-2xl mx-auto flex items-center gap-3">
                    <span className={`flex-1 text-xs ${invalid || draftError ? 'text-amber-700' : 'text-gray-500'}`}>{footerMessage}</span>
                    {inLine ? (
                        // LINE 裡不送出導出（下載不了，卻會被記為已導出），改成用手機瀏覽器開啟
                        <button
                            onClick={openInBrowser}
                            className="bg-rose-600 text-white px-4 py-2.5 rounded-lg font-bold text-sm"
                        >
                            用手機瀏覽器開啟以導出
                        </button>
                    ) : (
                        <button
                            onClick={handleExportClick}
                            disabled={busy || anyUploading || selected.length === 0 || !!invalid || draftError}
                            className="bg-orange-600 text-white px-5 py-2.5 rounded-lg font-bold text-sm hover:bg-orange-700 disabled:opacity-40"
                        >
                            {busy ? '處理中...' : '⬇️ 導出露天批量上架'}
                        </button>
                    )}
                </div>
            </div>

            {/* 露天照片共用的選檔框：手機會讓使用者選拍照或從相簿選 */}
            <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => {
                    const file = e.target.files?.[0]
                    const target = photoTarget.current
                    e.target.value = '' // 同一張照片再選一次也要觸發
                    if (file && target) uploadPhoto(target, file)
                }}
            />

            {/* 群內剩卡加購還開著時，導出前先選擇 */}
            {choiceOpen && (
                <div className="fixed inset-0 z-30 bg-black/40 flex items-end sm:items-center justify-center p-4" role="dialog" aria-modal="true">
                    <div className="bg-white rounded-2xl shadow-xl w-full max-w-sm p-5 space-y-3">
                        <h2 className="font-bold text-slate-800">群內剩卡加購還開著</h2>
                        <p className="text-xs text-gray-600">
                            剩卡上露天後，群友也還能在群內買同一批剩卡，兩邊可能重複賣出同一張卡。要怎麼處理？
                        </p>
                        <button onClick={closeAndExport} className="w-full bg-orange-600 text-white py-2.5 rounded-lg font-bold text-sm">
                            關閉群內加購，再導出（建議）
                        </button>
                        <button
                            onClick={() => {
                                setChoiceOpen(false)
                                handleExport()
                            }}
                            className="w-full border border-slate-300 text-slate-700 py-2.5 rounded-lg font-bold text-sm"
                        >
                            兩邊都賣，直接導出
                        </button>
                        <p className="text-[11px] text-amber-800 bg-amber-50 rounded px-2 py-1.5">
                            選「兩邊都賣」：群友在群內買走後，露天的數量不會自動減少，要到露天手動調整；露天賣出後，請到開盒配卡調低開出張數（原因填「已在露天售出」）。
                        </p>
                        <button onClick={() => setChoiceOpen(false)} className="w-full text-xs text-gray-500 underline">
                            取消
                        </button>
                    </div>
                </div>
            )}
        </main>
    )
}
