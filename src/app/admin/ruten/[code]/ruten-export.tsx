'use client'

import { useEffect, useRef, useState } from 'react'
import { ask, notify } from '@/app/_components/dialog'
import Link from 'next/link'
import { useParams, useSearchParams } from 'next/navigation'
import { DEFAULT_RUTEN_SETTINGS, MAX_RUTEN_PRICE, buildTitle, exportImage, formulaPrice, photoSummary, sharedRefCards, validateRutenSettings, type RutenItem, type RutenSettings } from '@/lib/ruten/ruten'
import { defaultRutenCategory, isItemMode, isSingleVariant } from '@/lib/box/category'
import AdminHeader, { adminHome } from '@/app/admin/_components/admin-header'
import LeftoverSaleToggle, { setLeftoverSale } from '@/app/admin/_components/leftover-sale-toggle'
import { IMAGES_ZIP_NAME, buildImagesZip, downloadBlob, loadPreview, readSettings, rutenApi, saveSettings, type Preview } from './export-helpers'
import StockQtyPanel from './stock-qty-panel'
import { ListingSettingsSection, PriceFormulaSection } from './settings-sections'
import BatchPricePanel from './batch-price-panel'
import JumpBar from './jump-bar'
import { useJumpToRow } from '@/app/admin/_components/use-jump-to-row'
import ItemRow from './item-row'
import ExportChoiceDialog from './export-choice-dialog'
import { usePhotoUpload } from './use-photo-upload'
import { useIsAdmin } from '@/app/admin/_components/use-role'
import { useLeaveGuard } from '@/app/admin/_components/use-leave-guard'

// 導出露天批量上架：匯出成 ruten_auction_new.csv
// - 單卡預購的剩卡（網址沒帶 ?sale=）：公布配卡後還有剩的卡，數量 = 剩餘張數
// - 上架露天（網址帶 ?sale=販售 id）：數量 = 手上張數，在這頁「手上張數」區改（露天賣掉的扣掉、補貨加上）；沒有群友價，露天價要個別指定或批次設定
//   已結束的上架只能看
// - 批次設定露天價：依稀有度一次填入露天價（只填進輸入框，按「儲存露天價」才生效）
// - 開出張數還有一鍵預填、沒確認的品項時提醒（張數可能比手上的卡多，上架後會超賣），導出前再確認一次
// - 開團的卡盒：上方有「群內剩卡加購」開關；群內加購還開著時按導出，先選「關閉群內加購再導出」或「兩邊都賣」
// - 露天價 = 個別指定的露天價（存在資料庫），否則用公式從群友價計算
// - 上架設定與公式記在這台裝置的瀏覽器，下次匯出不用重填
// - 匯出預覽上方有固定的搜尋列：輸入卡號後幾碼或卡名，跳到該卡並選取露天價欄
// - 手機輸入時：鍵盤打開期間隱藏底部的導出列；點價格欄後自動捲到不被搜尋列或鍵盤遮住的位置
// - 露天主圖：有實卡照用實卡照，沒有就先顯示並使用參考卡圖（卡片管理的卡圖，標「參考圖」）；點縮圖拍照或選圖換成實卡照
//   （瀏覽器縮圖成 JPEG 後直接傳到 R2），實卡照按 ✕ 拿掉就回到參考圖；參考卡圖不會被刪或改。兩種都沒有的「圖片1」留空
// - 照畫面上看到的導出：導出前提醒這次實卡照、參考圖、沒有圖各幾項，確認後才導出；同一張卡不同稀有度都用參考圖時在清單上方提醒
// - 導出 = 下載 ruten_auction_new.csv + images.zip（瀏覽器從 R2 抓本次有照片的品項打包，圖片放在 ZIP 最外層）
// - 防止重複刊登：導出過的品項預設不勾選；導出後剩卡張數變了會提醒到露天調整；沒有真的上傳到露天可清除導出標記
//
// 這個檔案管資料、勾選、露天價草稿與導出流程；畫面區塊拆在同資料夾：
// settings-sections（公式、上架設定）、batch-price-panel、jump-bar（搜尋列；捲動用 _components/use-jump-to-row）、item-row、export-choice-dialog、
// use-photo-upload（拍照上傳）、export-helpers（載入、下載、打包 ZIP）

export default function RutenExport({ switcher }: { switcher?: React.ReactNode }) {
    const { code } = useParams<{ code: string }>()
    const sale = useSearchParams().get('sale')
    const api = rutenApi(code, sale)
    const [preview, setPreview] = useState<Preview | null>(null)
    const [settings, setSettings] = useState<RutenSettings>(DEFAULT_RUTEN_SETTINGS)
    // 個別露天價的草稿：'' = 清除（改回公式）
    const [drafts, setDrafts] = useState<Record<number, string>>({})
    const [busy, setBusy] = useState(false)
    // 群內剩卡加購還開著時，導出前的選擇視窗
    const [choiceOpen, setChoiceOpen] = useState(false)
    // 有剩卡但還沒設露天價時，導出前的三選一視窗（去填價格 / 略過照樣導出 / 取消）
    const [noPriceDialog, setNoPriceDialog] = useState(false)
    // 勾選要導出的品項：沒改過的依預設（沒導出過的勾選）
    const [picked, setPicked] = useState<Record<number, boolean>>({})
    // 上次導出的檔案：手機瀏覽器可能擋掉連續下載，保留讓管理員分別再下載一次
    const [lastCsv, setLastCsv] = useState<{ blob: Blob; rows: number } | null>(null)
    const [lastZip, setLastZip] = useState<{ blob: Blob; count: number } | null>(null)
    // 手上張數區塊有尚未儲存的修改
    const [stockDirty, setStockDirty] = useState(false)
    const settingsLoaded = useRef(false)
    // LINE 內建瀏覽器不支援下載網頁產生的檔案：可以拍照、設定價格，導出要改用手機瀏覽器或電腦
    // （頁面資料在瀏覽器載入後才顯示，伺服器端算出 false 不會造成畫面不一致）
    const [inLine] = useState(() => typeof navigator !== 'undefined' && /\bLine\//i.test(navigator.userAgent))
    const openInBrowser = () => {
        // openExternalBrowser=1：LINE 會改用手機預設的瀏覽器開啟
        const url = new URL(window.location.href)
        url.searchParams.set('openExternalBrowser', '1')
        window.location.href = url.toString()
    }

    const jump = useJumpToRow({ layoutKey: preview, rowPrefix: 'ruten-row-', inputId: 'ruten-price-{id}' })
    const setItem = (skuId: number, patch: Partial<RutenItem>) =>
        setPreview((p) => (p ? { ...p, items: p.items.map((i) => (i.skuId === skuId ? { ...i, ...patch } : i)) } : p))
    // 群內剩卡停售開關只有管理員能用（助手看不到開關，導出時也不能選「關閉群內加購再導出」）
    const admin = useIsAdmin() === true
    const photo = usePhotoUpload((skuId, rutenImageUrl) => setItem(skuId, { rutenImageUrl }))

    useEffect(() => {
        let ignore = false
        loadPreview(api).then((p) => {
            if (ignore) return
            setSettings(readSettings(p.box))
            settingsLoaded.current = true
            setPreview(p)
        })
        return () => {
            ignore = true
        }
    }, [api])

    const update = (patch: Partial<RutenSettings>) => setSettings((prev) => ({ ...prev, ...patch }))
    const invalid = validateRutenSettings(settings)

    // 設定有效時自動記在這台裝置（不用等按導出才存）；卡盒與周邊分開存
    useEffect(() => {
        if (!settingsLoaded.current || invalid || !preview?.box) return
        const boxInfo = preview.box
        const timer = window.setTimeout(() => saveSettings(settings, boxInfo), 400)
        return () => window.clearTimeout(timer)
    }, [settings, invalid, preview?.box])

    // 上架露天：伺服器回傳所有品項（手上張數區可以從 0 改上去）；預覽只列有張數或導出過的
    const allItems = preview?.items ?? []
    const items = preview?.box?.stock ? allItems.filter((i) => i.qty > 0 || i.exportedAt) : allItems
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
    // 有剩卡、但沒有露天價（也算不出公式價）的：不會導出，導出前提醒、可以一項一項跳過去填
    const noPrice = preview?.box?.ended ? [] : items.filter((i) => i.qty > 0 && finalOf(i) === null)
    const [fixingPrice, setFixingPrice] = useState(false)
    const dirty = Object.keys(drafts).length > 0
    // 導出中（打包照片、產生 CSV）：換到後台其他頁會在背景做完並自動下載，不用問；
    // 關分頁 / 重新整理才會中斷；若有未儲存的露天價或手上張數修改，離開前先確認
    const [exporting, setExporting] = useState(false)
    // 導出按鈕上的進度（下載照片 37 / 300、打包中）；null = 顯示「處理中...」
    const [exportProgress, setExportProgress] = useState<string | null>(null)
    const itemModeFlag = isItemMode(preview?.box)
    const qtyWord = itemModeFlag ? '數量' : '張數'
    // 已結束（唯讀）又沒有剛導出的檔案要補下載：底部導出列只會是灰掉的按鈕，不佔手機畫面
    const hideBottomBar = !!preview?.box?.ended && !lastCsv && !lastZip
    useLeaveGuard(
        exporting || photo.anyUploading || dirty || stockDirty,
        exporting || photo.anyUploading
            ? null
            : () => ({
                  title: '尚未儲存變更',
                  message: `還有沒儲存的露天價或手上${qtyWord}修改，現在離開會遺失這些修改。確定離開？`,
                  confirmText: '放棄並離開',
              })
    )
    const lastJumped = useRef<number | null>(null)
    const jumpToNoPrice = () => {
        const target = noPrice.find((i) => i.skuId !== lastJumped.current) ?? noPrice[0]
        if (!target) return
        lastJumped.current = target.skuId
        setFixingPrice(true)
        jump.jump(target.skuId)
    }
    const isPicked = (i: RutenItem) => canExport(i) && (picked[i.skuId] ?? !i.exportedAt)
    const selected = exportable.filter(isPicked)
    const totalQty = selected.reduce((sum, i) => sum + i.qty, 0)
    // 圖片：沒有實卡照的用參考圖（photoSummary），兩種都沒有的才算沒照片
    const photos = photoSummary(selected)
    const missingPhotos = photos.none
    const sharedRef = sharedRefCards(items.filter((i) => i.qty > 0))
    // 導出後剩卡張數變了（退卡、群內又買走等），要到露天手動調整數量
    const qtyChanged = items.filter((i) => i.exportedAt && i.exportedQty !== null && i.exportedQty !== i.qty)
    const exportedCount = items.filter((i) => i.exportedAt).length

    const setDraftPrice = (item: RutenItem, value: string) => {
        const orig = item.rutenPrice === null ? '' : String(item.rutenPrice)
        setDrafts((prev) => {
            if (value === orig) {
                if (!(item.skuId in prev)) return prev
                const next = { ...prev }
                delete next[item.skuId]
                return next
            }
            return { ...prev, [item.skuId]: value }
        })
    }

    // 導出紀錄的調整（PATCH）：清除導出標記，或記下已在露天調整數量
    const patchExported = async (body: Record<string, number[]>, failLabel: string) => {
        setBusy(true)
        try {
            const data = await fetch(api, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(body),
            }).then((r) => r.json())
            if (!data.success) throw new Error(data.error)
            setPreview(await loadPreview(api))
            return true
        } catch (e) {
            console.error(e)
            await notify(`${failLabel}：${e instanceof Error ? e.message : '請確認網路狀態'}`)
            return false
        } finally {
            setBusy(false)
        }
    }

    // 清除導出標記：下載後沒有真的上傳到露天時使用，品項會回到「未導出」
    const clearExported = async (targets: RutenItem[]) => {
        if (targets.length === 0) return
        const label = targets.length === 1 ? `${targets[0].cardNumber} ${targets[0].rarity}` : `${targets.length} 個品項`
        if (!(await ask(`清除 ${label} 的導出標記？\n\n只有在下載後「沒有」上傳到露天時才清除；已經上架的再導出一次會在露天重複刊登。`, { danger: true, confirmText: '清除' }))) return
        if (await patchExported({ clearExported: targets.map((i) => i.skuId) }, '清除失敗')) {
            setPicked((p) => {
                const next = { ...p }
                for (const i of targets) delete next[i.skuId]
                return next
            })
        }
    }

    // 已在露天把數量改成目前剩卡張數：導出紀錄的張數更新為目前張數，提醒消失
    const markQtyAdjusted = (targets: RutenItem[]) => patchExported({ qtyAdjusted: targets.map((i) => i.skuId) }, '更新失敗')

    // 批次設定露天價：只填進露天價欄的草稿
    const applyBatch = (skuIds: number[], value: string) =>
        setDrafts((prev) => ({ ...prev, ...Object.fromEntries(skuIds.map((id) => [id, value])) }))

    // 儲存個別露天價；成功回傳 true
    const saveOverrides = async () => {
        // expected：載入時看到的露天價；有人剛改過時伺服器整批不存、回傳那幾項的最新露天價
        const loaded = new Map((preview?.items ?? []).map((i) => [i.skuId, i.rutenPrice]))
        const changed = Object.entries(drafts).map(([skuId, v]) => ({
            skuId: Number(skuId),
            rutenPrice: v === '' ? null : Number(v),
            ...(loaded.has(Number(skuId)) ? { expected: loaded.get(Number(skuId)) ?? null } : {}),
        }))
        if (changed.length === 0) return true
        const res = await fetch(api, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ items: changed }),
        })
        const data = await res.json()
        if (res.status === 409 && Array.isArray(data.conflicts)) {
            // 只把那幾列換成最新露天價、清掉自己在那幾列的輸入，其他輸入保留
            const latest = new Map<number, number | null>(data.conflicts.map((c: { skuId: number; value: number | null }) => [c.skuId, c.value]))
            setPreview((prev) => (prev ? { ...prev, items: prev.items.map((i) => (latest.has(i.skuId) ? { ...i, rutenPrice: latest.get(i.skuId) ?? null } : i)) } : prev))
            setDrafts((prev) => Object.fromEntries(Object.entries(prev).filter(([id]) => !latest.has(Number(id)))))
            await notify(`${data.error}\n\n其他品項的輸入還在，確認後再存一次。`, { title: '有人剛改過露天價' })
            return false
        }
        if (!data.success) {
            await notify('露天價儲存失敗: ' + data.error)
            return false
        }
        setDrafts({})
        setPreview(await loadPreview(api))
        return true
    }

    const handleSaveOverrides = async () => {
        setBusy(true)
        try {
            await saveOverrides()
        } catch (e) {
            console.error(e)
            await notify('儲存請求失敗，請確認網路狀態')
        } finally {
            setBusy(false)
        }
    }

    useEffect(() => {
        if (!noPriceDialog) return
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') setNoPriceDialog(false)
        }
        window.addEventListener('keydown', onKey)
        return () => window.removeEventListener('keydown', onKey)
    }, [noPriceDialog])

    // 按「導出」：檢查 → 預填提醒 → 開團且群內加購還開著時先選擇 → 導出
    const handleExportClick = async (skipNoPriceCheck = false) => {
        if (invalid) {
            await notify(invalid)
            return
        }
        if (draftError) {
            await notify('有露天價格式錯誤，請修正後再匯出')
            return
        }
        if (photo.anyUploading) {
            await notify('還有照片上傳中，請等上傳完成再導出')
            return
        }
        if (
            stockDirty &&
            !(await ask(`「手上${qtyWord}」還有尚未儲存的修改，現在導出會使用舊的${qtyWord}。\n\n確定要照舊${qtyWord}導出？`, {
                title: `手上${qtyWord}尚未儲存`,
                confirmText: `照舊${qtyWord}導出`,
                cancelText: `先回去存${qtyWord}`,
            }))
        ) {
            return
        }
        // 有剩卡但沒有露天價的：不會導出，先顯示三選一對話框（按取消或 Esc 不會繼續導出）
        if (!skipNoPriceCheck && noPrice.length > 0) {
            setNoPriceDialog(true)
            return
        }
        if (selected.length === 0) {
            await notify('請勾選要導出的品項')
            return
        }
        // 圖片確認：
        // - 周邊模式：商品圖（ref）與款式照（real）都算已有商品照片，只在真的有「沒有圖」的品項時才確認
        // - 卡盒模式：有沒拍實卡照的（用參考圖或沒有圖）時列出圖片組成確認
        if (itemModeFlag ? photos.none > 0 : photos.ref + photos.none > 0) {
            const lines = itemModeFlag
                ? [
                      photos.real + photos.ref > 0 && `・有商品圖 ${photos.real + photos.ref} 項`,
                      `・沒有圖 ${photos.none} 項（「圖片1」留空，上架後可到露天後台補圖）`,
                  ].filter(Boolean)
                : [
                      `・實卡照 ${photos.real} 項`,
                      photos.ref > 0 && `・參考圖 ${photos.ref} 項（沒拍實卡照，用卡片管理的卡圖；不分稀有度，可能和實際稀有度不同）`,
                      photos.none > 0 && `・沒有圖 ${photos.none} 項（「圖片1」留空，上架後可到露天後台補圖）`,
                  ].filter(Boolean)
            if (
                !(await ask(
                    `📷 這次導出的圖片：\n${lines.join('\n')}\n\n${itemModeFlag ? '有些商品沒有圖片，確定要導出？' : '有些品項沒有實卡照，確定要用這個版本導出？'}`,
                    {
                        confirmText: '照這個版本導出',
                        cancelText: itemModeFlag ? '先去補圖' : '先去換圖',
                    }
                ))
            )
                return
        }
        if (
            preview &&
            preview.prefilledCount > 0 &&
            !(await ask(
                `⚠️ 還有 ${preview.prefilledCount} 項的開出張數是預填的、沒有確認過，上架張數可能比手上的卡多（買家下單後會沒貨）。\n\n確定照目前的張數導出？`
            ))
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
        if (ok) setPreview(await loadPreview(api))
        setBusy(false)
        if (ok) await handleExport()
    }

    const handleExport = async () => {
        saveSettings(settings, preview?.box)
        setBusy(true)
        setExporting(true)
        // 伺服器已產生 CSV 並記為已導出：之後出錯也不能顯示「匯出失敗」，否則管理員可能再導一次
        let serverExported = false
        try {
            // 有改過但還沒存的露天價先存，匯出才會用到
            if (!(await saveOverrides())) return
            const skuIds = selected.map((i) => i.skuId)
            // 先打包照片：有照片抓不到就停在這裡，還沒產生 CSV、也不會記為已導出
            // 實卡照優先；沒有實卡照的用參考卡圖（跟畫面上顯示的一樣）
            const images = selected.flatMap((item) => {
                const img = exportImage(item)
                return img ? [{ item, ...img }] : []
            })
            const refCount = images.filter((i) => i.isRef).length
            let zip: Blob | null = null
            if (images.length > 0) {
                try {
                    zip = await buildImagesZip(images, (done, total) =>
                        setExportProgress(done === null ? '打包照片中...' : `下載照片 ${done} / ${total}`)
                    )
                    setExportProgress(null)
                } catch (e) {
                    console.error(e)
                    await notify(`照片打包失敗，這次沒有導出：${e instanceof Error ? e.message : '請確認網路狀態'}\n\n可重新上傳該張照片或移除後再導出。`)
                    return
                }
            }

            const res = await fetch(api, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                // photoSkuIds：ZIP 裡有照片的品項，CSV「圖片1」只替這些品項填檔名（頁面資料較舊時，CSV 才不會寫到 ZIP 沒有的圖檔）
                body: JSON.stringify({ ...settings, skuIds, photoSkuIds: images.map((i) => i.item.skuId) }),
            })
            if (!res.ok) {
                const data = await res.json().catch(() => ({ error: '匯出失敗' }))
                await notify('匯出失敗: ' + data.error)
                return
            }
            serverExported = true
            const csvBlob = await res.blob()
            const rows = Number(res.headers.get('X-Ruten-Rows') ?? 0)
            const replaced = Number(res.headers.get('X-Ruten-Replaced') ?? 0)
            downloadBlob(csvBlob, 'ruten_auction_new.csv') // 露天規定的檔名
            setLastCsv({ blob: csvBlob, rows })
            if (zip) {
                downloadBlob(zip, IMAGES_ZIP_NAME)
                setLastZip({ blob: zip, count: images.length })
            } else {
                setLastZip(null)
            }
            await notify(
                `已下載 ${rows} 項：ruten_auction_new.csv${zip ? ` + ${IMAGES_ZIP_NAME}（${images.length} 張圖${!itemModeFlag && refCount > 0 ? `，其中 ${refCount} 張是參考卡圖` : ''}）` : '（沒有照片）'}\n` +
                    `到露天「批量新登商品」分別選擇 CSV${zip ? ' 和 ZIP' : ''} 上傳。` +
                    (zip ? '\n沒看到 ZIP 下載的話，按頁面下方的「再下載圖片 ZIP」。' : '') +
                    (replaced > 0
                        ? `\n\n⚠️ 有 ${replaced} 列含有 Big5 無法表示的字（例如表情符號、部分日文），已變成「?」。可以改用 UTF-8 編碼，清除導出標記後再匯出一次，或調整範本。`
                        : '')
            )

            // 導出的品項已記為已導出：重新載入，勾選回到預設（沒導出過的才勾）
            // 這裡失敗不代表導出失敗（檔案已下載、伺服器已記錄），不能讓管理員以為沒導出而再導一次
            setPicked({})
            const fresh = await loadPreview(api)
            if (fresh.error) {
                await notify('檔案已下載、品項已記為已導出，但畫面更新失敗。請重新整理頁面，不要再導出一次（會在露天重複刊登）。')
            } else {
                setPreview(fresh)
            }
        } catch (e) {
            console.error(e)
            await notify(
                serverExported
                    ? '品項已記為已導出，但下載檔案時發生錯誤。請重新整理頁面，若沒有拿到檔案，清除這些品項的導出標記後再導出。'
                    : '匯出請求失敗，請確認網路狀態'
            )
        } finally {
            setExporting(false)
            setExportProgress(null)
            setBusy(false)
        }
    }

    if (!preview) return <div className="p-8 text-center text-gray-500">載入中...</div>

    if (preview.error || !preview.box) {
        return (
            <main className="min-h-screen bg-gray-100 text-gray-800">
                <AdminHeader title="🛒 導出露天批量上架工具" backHref={adminHome(code)} />
                <div className="max-w-2xl mx-auto p-4">{switcher}</div>
                <p className="p-8 text-center text-gray-500">{preview.error || '找不到此卡盒'}</p>
            </main>
        )
    }

    const itemMode = isItemMode(preview.box)
    const unit = itemMode ? '件' : '張'
    const footerMessage = invalid
        ? invalid
        : draftError
          ? '有露天價格式錯誤'
          : `勾選 ${selected.length} 項・${totalQty} ${unit}${missingPhotos > 0 ? `・${missingPhotos} 項沒照片` : ''}${
                dirty ? `・${Object.keys(drafts).length} 項露天價未儲存` : ''
            }`

    return (
        <main className={`min-h-screen bg-gray-100 text-gray-800 ${hideBottomBar ? 'pb-6' : lastCsv || lastZip ? 'pb-36' : 'pb-28'}`}>
            <AdminHeader
                title="🛒 導出露天批量上架工具"
                subtitle={`${preview.box.stock ? '露天上架' : preview.box.direct ? '不開團' : '單卡預購庫存'} ${items.filter((i) => i.qty > 0).length} 項`}
                backHref={adminHome(code)}
            />

            <div className="max-w-2xl mx-auto p-4 space-y-4">
                {switcher}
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
                {preview.box.stock ? (
                    <div className="bg-sky-50 border border-sky-200 text-sky-900 text-xs p-3 rounded-lg space-y-1">
                        <p>
                            <strong>露天上架</strong>（{new Date(preview.box.createdAt).toLocaleDateString()} 開始）：
                            {itemMode ? '數量 = 手上數量。' : '群友看不到，數量 = 手上張數。'}
                            {preview.box.ended && <strong> 這次上架已經結束，只能查看。</strong>}
                        </p>
                        <p>
                            {itemMode
                                ? '露天價請在下方逐項填寫，或用「批次設定露天價」依款式一次填入。'
                                : '沒有群友價，露天價請在下方逐張填寫，或用「批次設定露天價」依稀有度一次填入。'}
                        </p>
                    </div>
                ) : preview.box.direct ? (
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
                    <div className="space-y-1 text-xs">
                        {preview.box.ended && (
                            <div className="bg-slate-100 border border-slate-300 text-slate-700 p-3 rounded-lg">
                                <strong>📦 這次單卡預購已結束</strong>：目前為唯讀狀態，無法再修改露天價、變更實卡照或導出。
                            </div>
                        )}
                        <p className="text-gray-500">
                            匯出公布配卡後還有剩的卡，數量為剩餘張數。露天價和群友價分開：可在下方個別指定，沒指定的依「露天價公式」從群友價計算。
                        </p>
                    </div>
                )}
                {preview.box.stock && !preview.box.ended && (
                    <StockQtyPanel
                        items={allItems}
                        api={api}
                        itemMode={itemMode}
                        onSaved={async () => setPreview(await loadPreview(api))}
                        onDirtyChange={setStockDirty}
                    />
                )}
                {/* 開團的卡盒：群內剩卡加購開關（剩卡轉露天時關閉，避免兩邊重複賣出） */}
                {!preview.box.direct && !preview.box.stock && !preview.box.ended && admin && (
                    <LeftoverSaleToggle
                        code={preview.box.code}
                        closedAt={preview.box.leftoverClosedAt}
                        onChange={async () => setPreview(await loadPreview(api))}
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
                {qtyChanged.length > 0 && !preview.box.ended && (
                    <div className="bg-amber-50 border border-amber-300 text-amber-900 text-xs p-3 rounded-lg space-y-1">
                        <p>
                            ⚠️ 有 <strong>{qtyChanged.length}</strong> 項導出後{itemMode ? '數量' : '庫存張數'}變了，請到露天後台調整數量（不要重新導出，會重複刊登）：
                        </p>
                        <ul className="space-y-0.5">
                            {qtyChanged.map((i) => (
                                <li key={i.skuId} className="flex items-center gap-2">
                                    <span className="flex-1">
                                        {i.cardNumber}
                                        {!(itemMode && isSingleVariant(i.rarity)) && ` ${i.rarity}`}：露天 {i.exportedQty} {unit} → 目前剩 <strong>{i.qty}</strong> {unit}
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

                {!preview.box.stock && !preview.box.direct && <PriceFormulaSection settings={settings} update={update} />}
                <ListingSettingsSection
                    settings={settings}
                    update={update}
                    itemMode={itemMode}
                    rarityItems={allItems}
                    defaultCategory={defaultRutenCategory(preview.box)}
                />

                {/* 預覽與個別露天價 */}
                <section className="bg-white rounded-xl shadow-sm border border-slate-200">
                    <div className="flex items-center justify-between px-4 pt-4 pb-2">
                        <h2 className="font-bold text-sm text-slate-700">
                            👀 匯出預覽（勾選 {selected.length} / {exportable.length} 項）
                        </h2>
                        {!preview.box.ended && dirty && (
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
                        {itemMode ? (
                            <>
                                在下方填入每個品項的露天價，會存起來下次沿用；沒有價格的品項會變淡、不會匯出。
                                <br />
                                📷 左側是露天主圖：沒拍實拍圖的先用商品清單的圖，點縮圖可拍照或換圖。導出過的品項預設不勾選，避免在露天重複刊登。
                            </>
                        ) : (
                            <>
                                露天價欄位留空 = 依公式計算（灰字為公式價）；填入數字 = 個別指定，會存起來下次沿用。沒有價格的庫存會變淡、不會匯出。
                                <br />
                                📷 左側是露天主圖：沒拍實卡照的先用參考圖（標「參考圖」），點縮圖可拍照或換圖；有實卡照時點縮圖可換圖或移除回參考圖。導出過的品項預設不勾選，避免在露天重複刊登。
                            </>
                        )}
                    </p>
                    {!preview.box.ended && exportable.length > 0 && (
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

                    {/* 多個稀有度 / 款式共用同一張圖的提醒 */}
                    {sharedRef.length > 0 && (
                        <p className="mx-4 mb-2 bg-amber-50 border border-amber-300 text-amber-900 rounded-lg px-3 py-2 text-[11px]">
                            {itemMode ? (
                                <>
                                    ⚠️ {sharedRef.length} 項多款式商品共用同一張商品圖（例：{sharedRef.slice(0, 3).join('、')}
                                    {sharedRef.length > 3 && '…'}）：不同款式在露天上會顯示同一張圖，若想區分顏色或款式可點縮圖個別換拍款式照。
                                </>
                            ) : (
                                <>
                                    ⚠️ {sharedRef.length} 張卡有兩個以上稀有度都用參考圖（例：{sharedRef.slice(0, 3).join('、')}
                                    {sharedRef.length > 3 && '…'}）：參考圖不分稀有度，露天上看不出差別，高稀有度建議換實卡照。
                                </>
                            )}
                        </p>
                    )}
                    {!preview.box.ended && items.length > 0 && (
                        <BatchPricePanel
                            items={items}
                            overrideValue={overrideValue}
                            onApply={applyBatch}
                            itemMode={itemMode}
                            defaultOpen={!itemMode && !!((preview.box.stock || preview.box.direct) && noPrice.length > 0)}
                        />
                    )}
                    {items.length > 0 && (
                        <JumpBar items={items} barRef={jump.barRef} top={jump.headerHeight} onJump={jump.jump} itemMode={itemMode}>
                            {fixingPrice && noPrice.length > 0 && (
                                <div className="flex items-center gap-2 bg-amber-50 border border-amber-300 text-amber-900 rounded-lg px-3 py-1.5 text-xs">
                                    <span className="flex-1">還有 {noPrice.length} 項沒露天價（不會導出）</span>
                                    <button type="button" onClick={jumpToNoPrice} className="font-bold underline">
                                        下一項 ↓
                                    </button>
                                    <button type="button" onClick={() => setFixingPrice(false)} aria-label="關閉提示" className="text-amber-700">
                                        ✕
                                    </button>
                                </div>
                            )}
                        </JumpBar>
                    )}
                    {items.length === 0 ? (
                        <p className="text-xs text-gray-400 text-center py-6">
                            {preview.box.stock
                                ? `目前手上${qtyWord}都是 0，請在上方「📦 手上${qtyWord} → 調整${qtyWord}」填入${qtyWord}。`
                                : preview.box.direct
                                  ? '還沒有填開出張數的品項，請先到開盒配卡填寫。'
                                  : '目前沒有庫存。'}
                        </p>
                    ) : (
                        <div className="divide-y divide-gray-100 text-xs">
                            {items.map((i) => (
                                <ItemRow
                                    key={i.skuId}
                                    item={i}
                                    title={buildTitle(settings.titleTemplate, i, settings)}
                                    formula={formulaOf(i)}
                                    value={overrideValue(i)}
                                    changed={drafts[i.skuId] !== undefined}
                                    exportOk={canExport(i)}
                                    picked={isPicked(i)}
                                    highlighted={jump.highlight === i.skuId}
                                    uploading={!!photo.uploading[i.skuId]}
                                    busy={busy}
                                    readOnly={preview.box?.ended ?? false}
                                    itemMode={itemMode}
                                    boxCode={preview.box?.code}
                                    onPick={(checked) => setPicked((p) => ({ ...p, [i.skuId]: checked }))}
                                    onOpenPhoto={() => photo.openPicker(i)}
                                    onRemovePhoto={() => photo.remove(i, itemModeFlag)}
                                    onClearExported={() => clearExported([i])}
                                    onPriceChange={(v) => setDraftPrice(i, v)}
                                    onPriceFocus={jump.keepInputVisible}
                                />
                            ))}
                        </div>
                    )}
                </section>
            </div>

            {/* 底部：導出按鈕（手機輸入時先隱藏，收起鍵盤後出現） */}
            {/* 手機打字時隱藏（typing-hidden，見 _components/typing-watcher），避免和鍵盤一起蓋住輸入格 */}
            {!hideBottomBar && (
            <div className="fixed bottom-0 inset-x-0 z-10 bg-white border-t shadow-lg px-3 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] typing-hidden">
                {(lastCsv || lastZip) && (
                    <div className="max-w-2xl mx-auto mb-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-gray-500">
                        <span>剛才的檔案沒下載到？</span>
                        <span className="flex items-center gap-3">
                            {lastCsv && (
                                <button
                                    type="button"
                                    onClick={() => downloadBlob(lastCsv.blob, 'ruten_auction_new.csv')}
                                    className="underline font-bold text-slate-700"
                                >
                                    再下載 CSV（{lastCsv.rows} 項）
                                </button>
                            )}
                            {lastZip && (
                                <button
                                    type="button"
                                    onClick={() => downloadBlob(lastZip.blob, IMAGES_ZIP_NAME)}
                                    className="underline font-bold text-slate-700"
                                >
                                    再下載圖片 ZIP（{lastZip.count} 張）
                                </button>
                            )}
                        </span>
                    </div>
                )}
                <div className="max-w-2xl mx-auto flex items-center gap-2">
                    <span className={`flex-1 min-w-0 text-xs ${invalid || draftError ? 'text-amber-700' : 'text-gray-500'}`}>{footerMessage}</span>
                    {!preview.box.ended && dirty && (
                        <button
                            type="button"
                            onClick={handleSaveOverrides}
                            disabled={busy || draftError}
                            className="shrink-0 bg-slate-800 text-white px-3 py-2.5 rounded-lg font-bold text-xs disabled:opacity-40"
                        >
                            💾 存價 ({Object.keys(drafts).length})
                        </button>
                    )}
                    {inLine ? (
                        // LINE 裡不送出導出（下載不了，卻會被記為已導出），改成用手機瀏覽器開啟
                        <button onClick={openInBrowser} className="shrink-0 bg-rose-600 text-white px-4 py-2.5 rounded-lg font-bold text-sm">
                            用手機瀏覽器開啟
                        </button>
                    ) : (
                        <button
                            onClick={() => void handleExportClick(false)}
                            disabled={busy || photo.anyUploading || (selected.length === 0 && noPrice.length === 0) || !!invalid || draftError || preview.box.ended}
                            className="shrink-0 bg-orange-600 text-white px-4 py-2.5 rounded-lg font-bold text-sm hover:bg-orange-700 disabled:opacity-40"
                        >
                            {busy ? (exportProgress ?? '處理中...') : '⬇️ 導出露天'}
                        </button>
                    )}
                </div>
            </div>
            )}

            {/* 露天照片共用的選檔框：手機會讓使用者選拍照或從相簿選 */}
            <input type="file" accept="image/*" className="hidden" {...photo.inputProps} />


            {noPriceDialog && (
                <div className="fixed inset-0 z-30 bg-black/40 flex items-end sm:items-center justify-center p-4" role="dialog" aria-modal="true">
                    <div className="bg-white rounded-2xl shadow-xl w-full max-w-sm p-5 space-y-3">
                        <h2 className="font-bold text-slate-800">有 {noPrice.length} 項還沒有露天價</h2>
                        <p className="text-xs text-gray-600 whitespace-pre-line">
                            {`${
                                itemMode
                                    ? `這 ${noPrice.length} 項有填數量、但沒有露天價，不會導出：`
                                    : `這 ${noPrice.length} 項有庫存、但沒有露天價（也算不出公式價），不會導出：`
                            }\n${noPrice
                                .slice(0, 8)
                                .map((i) => `${i.cardNumber}${itemMode && isSingleVariant(i.rarity) ? '' : ` ${i.rarity}`} ${i.name}`)
                                .join('\n')}${noPrice.length > 8 ? `\n…還有 ${noPrice.length - 8} 項` : ''}`}
                        </p>
                        <button
                            onClick={() => {
                                setNoPriceDialog(false)
                                lastJumped.current = null
                                jumpToNoPrice()
                            }}
                            className="w-full bg-orange-600 text-white py-2.5 rounded-lg font-bold text-sm"
                        >
                            去填價格
                        </button>
                        {selected.length > 0 && (
                            <button
                                onClick={() => {
                                    setNoPriceDialog(false)
                                    void handleExportClick(true)
                                }}
                                className="w-full border border-slate-300 text-slate-700 py-2.5 rounded-lg font-bold text-sm"
                            >
                                略過這 {noPrice.length} 項，照樣導出（{selected.length} 項）
                            </button>
                        )}
                        <button onClick={() => setNoPriceDialog(false)} className="w-full text-xs text-gray-500 underline py-1">
                            取消
                        </button>
                    </div>
                </div>
            )}

            {/* 群內剩卡加購還開著時，導出前先選擇 */}
            {choiceOpen && (
                <ExportChoiceDialog
                    onCloseAndExport={admin ? closeAndExport : undefined}
                    onExportBoth={() => {
                        setChoiceOpen(false)
                        handleExport()
                    }}
                    onCancel={() => setChoiceOpen(false)}
                />
            )}
        </main>
    )
}
