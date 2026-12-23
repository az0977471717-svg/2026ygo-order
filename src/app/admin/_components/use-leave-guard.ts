'use client'

import { useEffect, useRef } from 'react'
import { useRouter } from 'next/navigation'
import { ask } from '@/app/_components/dialog'

export type LeavePrompt = { title: string; message: string; confirmText?: string; cancelText?: string }

// prompt：每次換頁時才呼叫，回傳 null = 這時候不用問（例：露天導出中、照片上傳中）
type Guard = { prompt: () => LeavePrompt | null; onLeave?: () => void }

// 目前進行中的保護：同一頁可能同時有好幾個（例：露天・庫存頁的露天價草稿＋批次補貨），各自登記、各自移除，
// 一個結束不會把另一個的保護清掉；給不是連結的換頁（例：頁首「切換型錄」）用 confirmLeave 先問
const guards = new Set<Guard>()

// 要用 router.push 換頁的按鈕先呼叫：沒有要問的直接回 true；有的話用第一個要問的保護問，確定才全部 onLeave() 並回 true
export async function confirmLeave(): Promise<boolean> {
    let p: LeavePrompt | null = null
    for (const g of guards) {
        p = g.prompt()
        if (p) break
    }
    if (!p) return true
    const ok = await ask(p.message, {
        title: p.title,
        confirmText: p.confirmText ?? '停止並離開',
        cancelText: p.cancelText ?? '留在這頁',
        danger: true,
    })
    if (ok) for (const g of [...guards]) g.onLeave?.()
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
    const latest = useRef<{ active: boolean; prompt: (() => LeavePrompt) | null; onLeave?: () => void }>({ active, prompt, onLeave })
    useEffect(() => {
        latest.current = { active, prompt, onLeave }
    })

    // 這一輪操作已經 onLeave 過了（按確定離開後換頁卸載，不要再停一次）
    const leftRef = useRef(false)
    useEffect(() => {
        if (!active) return
        leftRef.current = false
        // 要不要問在換頁當下才決定（用最新的 prompt）：進行中的狀態會變（例：先改價沒存 → 按導出 → 導出完），
        // 只在一開始決定會變成該問不問、或 prompt 已經變 null 還去呼叫
        const guard: Guard = {
            prompt: () => latest.current.prompt?.() ?? null,
            onLeave: () => {
                leftRef.current = true
                latest.current.onLeave?.()
            },
        }
        guards.add(guard)
        const onBeforeUnload = (e: BeforeUnloadEvent) => e.preventDefault()
        const onClick = async (e: MouseEvent) => {
            if (!guard.prompt()) return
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
            guards.delete(guard)
            window.removeEventListener('beforeunload', onBeforeUnload)
            document.removeEventListener('click', onClick, true)
        }
    }, [active, router])

    // 離開這頁（卸載，或換頁後被藏起來）時還在跑：停下
    useEffect(
        () => () => {
            if (latest.current.active && !leftRef.current) latest.current.onLeave?.()
        },
        []
    )
}
