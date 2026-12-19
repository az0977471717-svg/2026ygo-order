'use client'

// 匯入卡表完成後的「匯入錯了？」：卡表內容不對 → 到卡片管理清空重匯；選錯卡盒 → 刪除這個型錄（設定頁用按鈕跳同頁區塊，新增型錄精靈用連結）
import Link from 'next/link'

type Props = { onManage?: () => void; onDelete?: () => void; onClose?: () => void; code?: string; onLeave?: (href: string) => void }

export default function WrongImportHint({ onManage, onDelete, onClose, code, onLeave }: Props) {
    const base = code ? `/admin/settings/${encodeURIComponent(code)}` : ''
    const action = (label: string, onClick: (() => void) | undefined, hash: string) =>
        onClick ? (
            <button type="button" onClick={onClick} className="underline font-bold text-sky-700">
                {label}
            </button>
        ) : onLeave ? (
            <button type="button" onClick={() => onLeave(`${base}#${hash}`)} className="underline font-bold text-sky-700">
                {label}
            </button>
        ) : (
            <Link href={`${base}#${hash}`} className="underline font-bold text-sky-700">
                {label}
            </Link>
        )
    return (
        <div className="relative bg-slate-50 border border-slate-200 rounded-lg px-3 py-2.5 text-xs text-slate-600 space-y-1">
            {onClose && (
                <button type="button" onClick={onClose} aria-label="關閉" className="absolute top-1.5 right-2 text-slate-400 hover:text-slate-600">
                    ✕
                </button>
            )}
            <p className="font-bold text-slate-700">匯入錯了？</p>
            <p>・卡表內容不對（漏卡、多了別盒的卡）：{action('清空卡表重新匯入 →', onManage, 'manage')}</p>
            <p>・選錯卡盒（代號、名稱都不對）：{action('刪除這個型錄 →', onDelete, 'delete')}</p>
        </div>
    )
}
