'use client'

import { busyHeaders } from '@/app/admin/_components/box-task'
import { useEffect, useRef, useState, type DragEvent } from 'react'
import { ask, notify } from '@/app/_components/dialog'
import { compressToJpeg } from '@/lib/ruten/image-compress'
import { CARD_IMAGE_MAX_BYTES, CARD_IMAGE_MAX_EDGE } from '@/lib/box/card-image'

// 卡片管理的卡圖上傳（群友卡盒頁卡名旁的縮圖，一張卡一張）
// - 清單每一列最前面一個卡圖格子：沒圖顯示「＋圖」，有圖顯示縮圖；點一下選取這張卡，下方出現操作列
// - 操作列：選擇圖片（手機可拍照或從相簿選）、移除；電腦選取後可按 Ctrl+V 貼上剛截的圖
// - 圖片檔拖到格子上也能上傳（不用先選取）
// - 上傳：瀏覽器縮圖轉 JPEG → 申請短效網址 → 直接傳到 R2 → 存入卡片（API：/api/admin/cards/[id]/image）
// 先不做裁切：截圖時請直接框好那張卡

export type ImageCard = { id: number; cardNumber: string; imageUrl: string | null }

// reference：補參考卡圖用（只補空的；已有卡圖回 null）
export async function uploadCardImage(cardId: number, file: Blob, reference?: 'yugipedia', boxCode?: string): Promise<string | null> {
    const jpeg = await compressToJpeg(file, CARD_IMAGE_MAX_BYTES, CARD_IMAGE_MAX_EDGE)
    const api = `/api/admin/cards/${cardId}/image`
    const sign = await fetch(api, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...busyHeaders(boxCode ?? '') },
        body: JSON.stringify({ size: jpeg.size }),
    }).then((r) => r.json())
    if (!sign.success) throw new Error(sign.error)
    const put = await fetch(sign.uploadUrl, { method: 'PUT', headers: { 'Content-Type': sign.contentType }, body: jpeg })
    if (!put.ok) throw new Error(`上傳到圖片空間失敗（HTTP ${put.status}）`)
    // 補參考卡圖：帶這台的憑證（其他裝置暫時不能改這盒的卡片，這台自己的存圖放行）
    const saved = await fetch(api, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', ...busyHeaders(boxCode ?? '') },
        body: JSON.stringify({ imageUrl: sign.imageUrl, ...(reference ? { reference } : {}) }),
    }).then((r) => r.json())
    if (!saved.success) throw new Error(saved.error)
    return saved.skipped ? null : saved.imageUrl
}

const firstImage = (files: FileList | null | undefined) => [...(files ?? [])].find((f) => f.type.startsWith('image/')) ?? null

// onSaved：上傳或移除成功後更新畫面上這張卡的卡圖
// locked：這頁正在做其他長時間操作（匯入、補參考卡圖、檢查卡名）：拖放與 Ctrl+V 貼圖也不上傳
// （<fieldset disabled> 只擋得住按鈕和輸入框，擋不住拖放與貼上事件）
export function useCardImages(onSaved: (cardId: number, imageUrl: string | null) => void, locked = false) {
    const lockedRef = useRef(locked)
    useEffect(() => {
        lockedRef.current = locked
    }, [locked])
    const [uploading, setUploading] = useState<Record<number, boolean>>({})
    const [activeId, setActiveId] = useState<number | null>(null)
    const inputRef = useRef<HTMLInputElement>(null)
    const target = useRef<ImageCard | null>(null)
    const setBusy = (id: number, busy: boolean) => setUploading((u) => ({ ...u, [id]: busy }))

    const upload = async (card: ImageCard, file: File) => {
        if (lockedRef.current) return
        setBusy(card.id, true)
        try {
            const url = await uploadCardImage(card.id, file)
            if (url) onSaved(card.id, url)
        } catch (e) {
            console.error(e)
            await notify(`${card.cardNumber}：${e instanceof Error ? e.message : '請確認網路狀態'}`, { title: '卡圖上傳失敗' })
        } finally {
            setBusy(card.id, false)
        }
    }

    const remove = async (card: ImageCard) => {
        if (!(await ask(`移除 ${card.cardNumber} 的卡圖？`, { danger: true, confirmText: '移除' }))) return
        setBusy(card.id, true)
        try {
            const data = await fetch(`/api/admin/cards/${card.id}/image`, { method: 'DELETE' }).then((r) => r.json())
            if (!data.success) throw new Error(data.error)
            onSaved(card.id, null)
        } catch (e) {
            console.error(e)
            await notify(e instanceof Error ? e.message : '請確認網路狀態', { title: '移除失敗' })
        } finally {
            setBusy(card.id, false)
        }
    }

    const openPicker = (card: ImageCard) => {
        target.current = card
        inputRef.current?.click()
    }

    // 選取中的卡：Ctrl+V 貼上圖片（在輸入框裡貼文字不攔）；Esc 取消選取
    const activeCard = useRef<ImageCard | null>(null)
    useEffect(() => {
        if (activeId === null) return
        const onPaste = (e: ClipboardEvent) => {
            const el = document.activeElement
            if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) return
            const file = firstImage(e.clipboardData?.files)
            const card = activeCard.current
            if (!file || !card) return
            e.preventDefault()
            upload(card, file)
        }
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') setActiveId(null)
        }
        document.addEventListener('paste', onPaste)
        document.addEventListener('keydown', onKey)
        return () => {
            document.removeEventListener('paste', onPaste)
            document.removeEventListener('keydown', onKey)
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [activeId])

    const toggleActive = (card: ImageCard) => {
        activeCard.current = card
        setActiveId((id) => (id === card.id ? null : card.id))
    }

    const fileInput = (
        <input
            ref={inputRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => {
                const file = firstImage(e.target.files)
                const card = target.current
                e.target.value = '' // 同一張圖再選一次也要觸發
                if (file && card) upload(card, file)
            }}
        />
    )

    return { uploading, activeId, toggleActive, openPicker, remove, upload, fileInput }
}

// 清單列最前面的卡圖格子（40×56）：點一下選取、拖曳圖片檔上傳
export function CardImageSlot({
    card,
    active,
    busy,
    onClick,
    onDropFile,
}: {
    card: ImageCard
    active: boolean
    busy: boolean
    onClick: () => void
    onDropFile: (file: File) => void
}) {
    const [over, setOver] = useState(false)
    const onDrop = (e: DragEvent) => {
        e.preventDefault()
        setOver(false)
        const file = firstImage(e.dataTransfer.files)
        if (file) onDropFile(file)
    }
    return (
        <button
            type="button"
            onClick={onClick}
            onDragOver={(e) => {
                e.preventDefault()
                setOver(true)
            }}
            onDragLeave={() => setOver(false)}
            onDrop={onDrop}
            disabled={busy}
            aria-pressed={active}
            aria-label={`${card.cardNumber} 卡圖${card.imageUrl ? '（已上傳）' : '（沒有卡圖）'}`}
            className={`shrink-0 w-10 h-14 rounded overflow-hidden flex items-center justify-center text-[10px] leading-tight ${
                active || over ? 'ring-2 ring-emerald-500' : ''
            } ${card.imageUrl ? 'bg-gray-100' : 'border border-dashed border-gray-300 text-gray-400 bg-gray-50 hover:bg-gray-100'}`}
        >
            {busy ? (
                <span className="text-gray-500">上傳中</span>
            ) : card.imageUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={card.imageUrl} alt="" loading="lazy" className="w-full h-full object-cover" />
            ) : (
                <span>＋圖</span>
            )}
        </button>
    )
}

// 選取卡圖格子後出現在該列下方的操作列
export function CardImageBar({
    card,
    busy,
    onPick,
    onRemove,
    onClose,
}: {
    card: ImageCard
    busy: boolean
    onPick: () => void
    onRemove: () => void
    onClose: () => void
}) {
    return (
        <div className="flex flex-wrap items-center gap-2 bg-emerald-50 border border-emerald-200 rounded-lg px-2 py-1.5">
            <button onClick={onPick} disabled={busy} className="bg-emerald-700 text-white px-2.5 py-1 rounded font-bold disabled:opacity-40">
                {card.imageUrl ? '換圖' : '選擇圖片'}
            </button>
            {card.imageUrl && (
                <button onClick={onRemove} disabled={busy} className="text-red-600 underline disabled:opacity-40">
                    移除
                </button>
            )}
            <span className="hidden sm:inline flex-1 min-w-0 text-[11px] text-emerald-800">電腦可直接按 Ctrl+V 貼上剛截的圖，或把圖片拖到格子上</span>
            <button onClick={onClose} className="text-gray-500 underline">
                完成
            </button>
        </div>
    )
}
