import { useRef, useState, type ChangeEvent } from 'react'
import { ask, notify } from '@/app/_components/dialog'
import { RUTEN_IMAGE_MAX_BYTES, type RutenItem } from '@/lib/ruten/ruten'
import { compressToJpeg } from '@/lib/ruten/image-compress'

// 露天主圖：拍照或選圖 → 縮圖成 JPEG → 申請短效網址 → 直接傳到 R2 → 存入品項
// 整頁共用一個隱藏的選檔框（inputProps 給 <input type="file">），手機會讓使用者選拍照或從相簿選
// onSaved：照片存好或移除後，更新畫面上該品項的照片網址

export function usePhotoUpload(onSaved: (skuId: number, rutenImageUrl: string | null) => void) {
    const [uploading, setUploading] = useState<Record<number, boolean>>({})
    const inputRef = useRef<HTMLInputElement>(null)
    const target = useRef<RutenItem | null>(null)
    const setBusy = (skuId: number, busy: boolean) => setUploading((u) => ({ ...u, [skuId]: busy }))

    const openPicker = (item: RutenItem) => {
        target.current = item
        inputRef.current?.click()
    }

    const upload = async (item: RutenItem, file: File) => {
        setBusy(item.skuId, true)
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
            onSaved(item.skuId, saved.imageUrl)
        } catch (e) {
            console.error(e)
            await notify(`${item.cardNumber} ${item.rarity} 照片上傳失敗：${e instanceof Error ? e.message : '請確認網路狀態'}`)
        } finally {
            setBusy(item.skuId, false)
        }
    }

    // itemMode：周邊模式叫「款式照」、退回顯示「商品圖」；卡盒叫「實卡照」、退回顯示「參考圖」
    const remove = async (item: RutenItem, itemMode = false) => {
        const photoWord = itemMode ? '款式照' : '實卡照'
        const refWord = itemMode ? '商品圖' : '參考圖'
        const back = item.refImageUrl
            ? `拿掉後改回顯示${refWord}（${refWord}不會被刪）。`
            : `這${itemMode ? '個品項' : '張卡'}沒有${refWord}，拿掉後「圖片1」會留空。`
        if (!(await ask(`拿掉 ${item.cardNumber} ${item.rarity} 的${photoWord}？
${back}`, { danger: true, confirmText: `拿掉${photoWord}` }))) return
        setBusy(item.skuId, true)
        try {
            const data = await fetch(`/api/admin/skus/${item.skuId}/ruten-image`, { method: 'DELETE' }).then((r) => r.json())
            if (!data.success) throw new Error(data.error)
            onSaved(item.skuId, null)
        } catch (e) {
            console.error(e)
            await notify(`移除失敗：${e instanceof Error ? e.message : '請確認網路狀態'}`)
        } finally {
            setBusy(item.skuId, false)
        }
    }

    const inputProps = {
        ref: inputRef,
        onChange: (e: ChangeEvent<HTMLInputElement>) => {
            const file = e.target.files?.[0]
            const item = target.current
            e.target.value = '' // 同一張照片再選一次也要觸發
            if (file && item) upload(item, file)
        },
    }

    return {
        uploading,
        anyUploading: Object.values(uploading).some(Boolean),
        openPicker,
        remove,
        inputProps,
    }
}
