'use client'

import { useRef, useState } from 'react'
import { ask, notify } from '@/app/_components/dialog'
import { CARD_IMAGE_MAX_BYTES, CARD_IMAGE_MAX_EDGE } from '@/lib/box/card-image'
import { compressToJpeg } from '@/lib/ruten/image-compress'

// 卡盒封面圖上傳元件（限管理員）：顯示在大廳卡片右側（方案 ③ 直式縮圖）
// 支援手動選擇／拍照上傳、依盒號從 Yugipedia 自動抓官方卡包／盒圖並壓縮存進 R2、移除
export default function BoxCoverEditor({
    code,
    coverImageUrl,
    allowYugipedia = true,
    onSaved,
}: {
    code: string
    coverImageUrl: string | null
    allowYugipedia?: boolean
    onSaved: (next: string | null) => void
}) {
    const [busy, setBusy] = useState<'upload' | 'yugipedia' | 'delete' | null>(null)
    const inputRef = useRef<HTMLInputElement>(null)
    const api = `/api/admin/boxes/${encodeURIComponent(code)}/cover`

    const uploadBlob = async (blob: Blob, source?: 'Yugipedia') => {
        const jpeg = await compressToJpeg(blob, CARD_IMAGE_MAX_BYTES, CARD_IMAGE_MAX_EDGE)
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
            body: JSON.stringify({ imageUrl: sign.imageUrl, ...(source ? { source } : {}) }),
        }).then((r) => r.json())
        if (!saved.success) throw new Error(saved.error)
        onSaved(saved.coverImageUrl)
    }

    const handleFile = async (file: File) => {
        setBusy('upload')
        try {
            await uploadBlob(file)
            await notify('已更新卡盒封面圖，大廳卡片會立即顯示。', { title: '封面圖已儲存' })
        } catch (e) {
            console.error(e)
            await notify(e instanceof Error ? e.message : '請確認網路狀態', { title: '封面上傳失敗' })
        } finally {
            setBusy(null)
            if (inputRef.current) inputRef.current.value = ''
        }
    }

    const handleYugipedia = async () => {
        setBusy('yugipedia')
        try {
            const res = await fetch(`${api}?yugipedia=1`)
            if (!res.ok) {
                const err = await res.json().catch(() => null)
                throw new Error(err?.error || `讀取失敗（HTTP ${res.status}）`)
            }
            const name = decodeURIComponent(res.headers.get('X-Cover-Name') ?? '')
            const blob = await res.blob()
            await uploadBlob(blob, 'Yugipedia')
            await notify(`已從 Yugipedia 套用封面圖${name ? `（${name}）` : ''}並存到圖片空間。`, { title: '封面圖已儲存' })
        } catch (e) {
            console.error(e)
            await notify(e instanceof Error ? e.message : '請確認網路狀態', { title: '自動找圖失敗' })
        } finally {
            setBusy(null)
        }
    }

    const handleRemove = async () => {
        if (!coverImageUrl) return
        if (!(await ask('移除這盒的封面圖？大廳卡片會改回純文字顯示。', { title: '移除封面圖', confirmText: '移除', danger: true }))) return
        setBusy('delete')
        try {
            const d = await fetch(api, { method: 'DELETE' }).then((r) => r.json())
            if (!d.success) throw new Error(d.error)
            onSaved(null)
        } catch (e) {
            console.error(e)
            await notify(e instanceof Error ? e.message : '請確認網路狀態', { title: '移除失敗' })
        } finally {
            setBusy(null)
        }
    }

    return (
        <div className="border-t border-slate-200 pt-3 space-y-2 text-xs text-gray-600">
            <p className="font-bold text-slate-700">🖼️ 卡盒封面圖（選填・顯示在大廳卡片右側）</p>
            <div className="flex items-start gap-3">
                <div className="w-[56px] h-[94px] shrink-0 rounded-lg border border-slate-200 bg-slate-50 overflow-hidden flex items-center justify-center text-[10px] text-gray-400 text-center">
                    {coverImageUrl ? (
                        // 封面圖在 R2 外部網址，不走 next/image 圖片優化（要設網域、可能產生費用）
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={coverImageUrl} alt={`${code} 封面`} className="w-full h-full object-cover" />
                    ) : (
                        <span>無封面</span>
                    )}
                </div>
                <div className="flex-1 min-w-0 space-y-2">
                    <div className="flex flex-wrap gap-1.5">
                        <input
                            ref={inputRef}
                            type="file"
                            accept="image/*"
                            className="hidden"
                            onChange={(e) => {
                                const f = e.target.files?.[0]
                                if (f) void handleFile(f)
                            }}
                        />
                        <button
                            type="button"
                            disabled={!!busy}
                            onClick={() => inputRef.current?.click()}
                            className="border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 font-bold px-3 py-1.5 rounded-lg disabled:opacity-40"
                        >
                            {busy === 'upload' ? '上傳中…' : coverImageUrl ? '更換圖片' : '上傳圖片'}
                        </button>
                        {allowYugipedia && (
                            <button
                                type="button"
                                disabled={!!busy}
                                onClick={() => void handleYugipedia()}
                                className="border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 font-bold px-3 py-1.5 rounded-lg disabled:opacity-40"
                            >
                                {busy === 'yugipedia' ? '找圖中…' : '從 Yugipedia 找圖'}
                            </button>
                        )}
                        {coverImageUrl && (
                            <button
                                type="button"
                                disabled={!!busy}
                                onClick={() => void handleRemove()}
                                className="border border-red-200 text-red-600 hover:bg-red-50 font-bold px-3 py-1.5 rounded-lg disabled:opacity-40"
                            >
                                {busy === 'delete' ? '移除中…' : '移除'}
                            </button>
                        )}
                    </div>
                    <p className="text-[11px] text-gray-500 leading-relaxed">
                        會自動壓縮並存到圖片空間；大廳的預購、整盒預購、現貨卡片共用這張圖。沒設定時維持純文字顯示。
                    </p>
                </div>
            </div>
        </div>
    )
}
