'use client'

import { useEffect, useRef, useState } from 'react'

// 手機往下捲時收起頁首的次要資訊（例如卡盒頁的大廳連結、卡盒名稱），往上捲或回到頂端再展開
// - 超過 threshold 才會收起；往上捲累積超過 UP_PX 才展開（避免手指微動就閃）
// - 收起 / 展開後頁首高度改變會讓內容位移、觸發捲動事件：切換後 SETTLE_MS 內不再判斷，避免來回跳
// - 手機打字中（鍵盤開著）時不切換
const UP_PX = 40
const SETTLE_MS = 350

export function useCollapseOnScroll(threshold = 80) {
    const [collapsed, setCollapsed] = useState(false)
    const state = useRef({ lastY: 0, upAccum: 0, settleUntil: 0, collapsed: false })

    useEffect(() => {
        const s = state.current
        s.lastY = window.scrollY
        const set = (v: boolean) => {
            if (s.collapsed === v) return
            s.collapsed = v
            s.upAccum = 0
            s.settleUntil = Date.now() + SETTLE_MS
            setCollapsed(v)
        }
        const onScroll = () => {
            const y = window.scrollY
            const dy = y - s.lastY
            s.lastY = y
            // 手機鍵盤開著（typing-watcher 標的 data-typing）時不切換；搜尋完焦點還留在輸入框但鍵盤已收起，照常收起
            if (document.documentElement.dataset.typing !== undefined) return
            if (Date.now() < s.settleUntil) return
            if (y <= threshold) return set(false)
            if (dy > 0) {
                s.upAccum = 0
                set(true)
            } else if (dy < 0) {
                s.upAccum -= dy
                if (s.upAccum >= UP_PX) set(false)
            }
        }
        window.addEventListener('scroll', onScroll, { passive: true })
        return () => window.removeEventListener('scroll', onScroll)
    }, [threshold])

    return collapsed
}
