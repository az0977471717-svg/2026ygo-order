'use client'

import { useEffect, useRef } from 'react'
import { useRouter } from 'next/navigation'
import { ask } from '@/app/_components/dialog'

export type LeavePrompt = { title: string; message: string; confirmText?: string; cancelText?: string }

type Guard = { prompt: (() => LeavePrompt) | null; onLeave?: () => void }

// 目前進行中的保護（同一時間頁面上只會有一個長時間操作）；給不是連結的換頁（例：頁首「切換型錄」）用 confirmLeave 先問
let current: Guard | null = null

// 要用 router.push 換頁的按鈕先呼叫：沒有進行中的操作直接回 true；有的話先問，確定才 onLeave() 並回 true
export async function confirmLeave(): Promise<boolean> {
    const g = current
    if (!g?.prompt) return true
    const p = g.prompt()
    const ok = await ask(p.message, {
        title: p.title,
        confirmText: p.confirmText ?? '停止並離開',
        cancelText: p.cancelText ?? '留在這頁',
        danger: true,
    })
    if (ok) g.onLeave?.()
    return ok
}

// 長時間操作進行中（補參考卡圖、讀取 / 匯入卡表、露天導出、加入型錄的自動匯入）共用的離開保護：
// - 點頁面上的連結（頁首、返回、其他頁）、頁首切換型錄（confirmLeave）：先問，確定才 onLeave() 再離開
//   prompt = null：不問（例：露天導出換頁後會在背景做完並下載），只擋關分頁 / 重新整理
// - 關分頁 / 重新整理：只能用瀏覽器內建的「確定要離開？」
// - 離開這頁（含手機「上一頁」，沒辦法先問）：一律 onLeave()（例：停止補圖），不在背景偷跑、
//   也不會回來再按一次變成兩個同時在跑
// prompt / onLeave 每次都用最新的（進度數字會變）
export function useLeaveGuard(active: boolean, prompt: (() => LeavePrompt) | null, onLeave?: () => void) {
    const router = useRouter()
    const latest = useRef<{ active: boolean } & Guard>({ active, prompt, onLeave })
    useEffect(() => {
        latest.current = { active, prompt, onLeave }
    })

    useEffect(() => {
        if (!active) return
        const guard: Guard = {
            prompt: latest.current.prompt && (() => latest.current.prompt!()),
            onLeave: () => latest.current.onLeave?.(),
        }
        current = guard
        const onBeforeUnload = (e: BeforeUnloadEvent) => e.preventDefault()
        const onClick = async (e: MouseEvent) => {
            if (!guard.prompt) return
            if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
            const a = (e.target as HTMLElement | null)?.closest?.('a[href]') as HTMLAnchorElement | null
            if (!a || a.target === '_blank' || a.hasAttribute('download')) return
            const href = a.getAttribute('href') ?? ''
            if (!href || href.startsWith('#')) return
            e.preventDefault()
            e.stopPropagation()
            if (await confirmLeave()) router.push(href)
        }
        window.addEventListener('beforeunload', onBeforeUnload)
        document.addEventListener('click', onClick, true)
        return () => {
            if (current === guard) current = null
            window.removeEventListener('beforeunload', onBeforeUnload)
            document.removeEventListener('click', onClick, true)
        }
    }, [active, router])

    // 離開這頁（卸載，或換頁後被藏起來）時還在跑：停下
    useEffect(
        () => () => {
            if (latest.current.active) latest.current.onLeave?.()
        },
        []
    )
}
