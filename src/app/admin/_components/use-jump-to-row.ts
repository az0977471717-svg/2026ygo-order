import { useEffect, useRef, useState } from 'react'
import { cardNameMatches } from '@/lib/box/display-name'

// 後台長列表的「跳到卡號」（定價與費用頁、露天導出頁共用）
// - 搜尋列固定在頁首下方（barRef 掛在搜尋列、top 用 headerHeight）
// - 跳到某品項：捲到搜尋列正下方、選取價格欄、該列暫時標亮 2 秒
// - rowPrefix：品項列的 id 前綴（列的 id = 前綴 + skuId）
// - inputId：跳過去後要選取的輸入框 id，{id} 會換成 skuId（例：'ruten-price-{id}'；固定 id 例：'panel-price'）
// - layoutKey：頁面內容變了（例如資料載入完成）要重新量頁首高度

export function useJumpToRow({ layoutKey, rowPrefix, inputId }: { layoutKey: unknown; rowPrefix: string; inputId: string }) {
    const [jumpTo, setJumpTo] = useState<{ skuId: number; seq: number } | null>(null)
    const [highlight, setHighlight] = useState<number | null>(null)
    const [headerHeight, setHeaderHeight] = useState(0)
    const jumpSeq = useRef(0)
    const barRef = useRef<HTMLDivElement>(null)

    // 只在頁面載入／視窗大小改變時量頁首高度（捲動時的逐幀高度改由 CSS 變數 --admin-header-h 同步，不觸發 React 重繪）
    useEffect(() => {
        const header = document.querySelector('header')
        if (!header) return
        const measure = () => setHeaderHeight(header.getBoundingClientRect().height)
        measure()
        window.addEventListener('resize', measure)
        return () => window.removeEventListener('resize', measure)
    }, [layoutKey])

    // 畫面更新（例如展開無人訂購區）後再捲動，並選取價格欄方便直接輸入
    useEffect(() => {
        if (!jumpTo) return
        const row = document.getElementById(`${rowPrefix}${jumpTo.skuId}`)
        const input = document.getElementById(inputId.replace('{id}', String(jumpTo.skuId))) as HTMLInputElement | null
        if (!row) return
        // 捲到固定搜尋列的正下方：捲動後搜尋列會貼在頁首下方，所以用「頁首高 + 搜尋列高」
        // （不能用搜尋列目前的位置：還沒捲動時它在原本的位置，比貼齊後低）；搜尋列高度會因內容而變，跳轉當下實際量
        const header = document.querySelector('header')?.getBoundingClientRect().height ?? 0
        const bar = barRef.current?.offsetHeight ?? 0
        window.scrollTo({ top: window.scrollY + row.getBoundingClientRect().top - header - bar - 8, behavior: 'smooth' })
        input?.focus({ preventScroll: true })
        input?.select()
        const timer = setTimeout(() => setHighlight((h) => (h === jumpTo.skuId ? null : h)), 2000)
        return () => clearTimeout(timer)
    }, [jumpTo, rowPrefix, inputId])

    const jump = (skuId: number) => {
        setHighlight(skuId)
        jumpSeq.current += 1
        setJumpTo({ skuId, seq: jumpSeq.current })
    }

    // 手機上讓聚焦的輸入格出現在「固定搜尋列下方、鍵盤上方」：等鍵盤彈出、畫面縮小後再量
    const keepInputVisible = (el: HTMLElement) => {
        setTimeout(() => {
            const rect = el.getBoundingClientRect()
            const header = document.querySelector('header')?.getBoundingClientRect().height ?? 0
            const bar = barRef.current?.offsetHeight ?? 0
            const minTop = header + bar + 8
            const maxBottom = (window.visualViewport?.height ?? window.innerHeight) - 8
            if (rect.top < minTop) window.scrollBy({ top: rect.top - minTop, behavior: 'smooth' })
            else if (rect.bottom > maxBottom) window.scrollBy({ top: rect.bottom - maxBottom, behavior: 'smooth' })
        }, 300)
    }

    return { barRef, headerHeight, highlight, jump, keepInputVisible }
}

type Searchable = { skuId: number; cardNumber: string; name: string; nameJp?: string | null }

// 依符合程度排序：卡號完全相同 → 卡號結尾相同（例：015 → IMPH-JP015）→ 卡號包含 → 卡名包含（中文、日文）
export function rankByQuery<T extends Searchable>(rows: T[], query: string): T[] {
    const kw = query.trim().toLowerCase()
    if (!kw) return []
    const num = (r: T) => r.cardNumber.toLowerCase()
    const seen = new Set<number>()
    return [
        rows.filter((r) => num(r) === kw),
        rows.filter((r) => num(r).endsWith(kw)),
        rows.filter((r) => num(r).includes(kw)),
        rows.filter((r) => cardNameMatches(r, kw)),
    ]
        .flat()
        .filter((r) => !seen.has(r.skuId) && seen.add(r.skuId))
}
