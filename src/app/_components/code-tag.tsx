// 卡盒代號小標籤（例：[CH03]）：標題一律放名稱，代號放這裡；周邊的代號是系統給的（ITEM…），不要用這個顯示
// 顏色跟著文字色（currentColor），後台深色頁首、群友暖色與深色主題都能用
export function CodeTag({ code, className = '' }: { code: string; className?: string }) {
    return <span className={`inline-block shrink-0 font-mono text-[11px] font-bold leading-none px-1.5 py-1 rounded border border-current/40 tracking-wide ${className}`}>{code}</span>
}
