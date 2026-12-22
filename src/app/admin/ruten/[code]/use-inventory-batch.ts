'use client'

import { useEffect, useState } from 'react'
import { ask, notify } from '@/app/_components/dialog'
import { RESTOCK_MAX } from '@/lib/inventory/inventory-batch'
import { MAX_SHOP_PRICE } from '@/lib/shop/shop-rules'
import type { StockItem } from './inventory-ops'

// 庫存區的批次模式：批次清除導出標記（勾選導出過的品項）、批次補貨（整表填 +N，最後按一次儲存）、設定現貨價（整表填價格）
// 補貨帶送出編號（requestId）：伺服器看到同一編號已存過就不再加；張數一改就換新編號，網路斷線後重送不會加兩次

export type BatchMode = 'unlist' | 'restock' | 'price' | null

// 現貨價草稿：只送有改的品項；空白 = 清掉（沿用群友價）
export function parsePriceDrafts(drafts: Record<number, string>, items: { skuId: number; shopPrice?: number | null }[]) {
    const changed: { skuId: number; shopPrice: number | null; expected: number | null }[] = []
    let invalid = 0
    for (const i of items) {
        const raw = drafts[i.skuId]
        if (raw === undefined) continue
        const v = raw.trim()
        const before = i.shopPrice ?? null
        const next = v === '' ? null : Number(v)
        if (next !== null && (!Number.isInteger(next) || next < 0 || next > MAX_SHOP_PRICE)) {
            invalid++
            continue
        }
        if (next !== before) changed.push({ skuId: i.skuId, shopPrice: next, expected: before })
    }
    return { changed, invalid }
}

// 補貨草稿：空白 = 不補；其他要是 1 ~ 999 的整數
export function parseRestockDrafts(drafts: Record<number, string>) {
    const items: { skuId: number; qty: number }[] = []
    let invalid = 0
    for (const [id, raw] of Object.entries(drafts)) {
        const v = raw.trim()
        if (!v) continue
        const n = Number(v)
        if (!Number.isInteger(n) || n < 1 || n > RESTOCK_MAX) invalid++
        else items.push({ skuId: Number(id), qty: n })
    }
    return { items, invalid, total: items.reduce((s, i) => s + i.qty, 0) }
}

export function useInventoryBatch({ api, items, unit, onSaved }: { api: string; items: StockItem[]; unit: string; onSaved: () => Promise<void> }) {
    const [mode, setMode] = useState<BatchMode>(null)
    const [picked, setPicked] = useState<Record<number, boolean>>({})
    const [drafts, setDrafts] = useState<Record<number, string>>({})
    const [requestId, setRequestId] = useState('')
    const [saving, setSaving] = useState(false)

    const pickedItems = items.filter((i) => picked[i.skuId] && !!i.stock.exportedAt)
    const unlistTotal = pickedItems.reduce((n, i) => n + i.stock.listed, 0)
    const restock = parseRestockDrafts(drafts)
    const prices = parsePriceDrafts(mode === 'price' ? drafts : {}, items)
    const dirty =
        mode === 'unlist' ? pickedItems.length > 0 : mode === 'restock' ? Object.values(drafts).some((v) => v.trim()) : mode === 'price' ? prices.changed.length > 0 || prices.invalid > 0 : false
    const leaveText = mode === 'unlist' ? '放棄這次勾選的清除導出標記？' : mode === 'price' ? '放棄這次改的現貨價？' : '放棄這次填的補貨張數？'

    // 有勾選或填了張數還沒存：離開頁面先確認
    useEffect(() => {
        if (!dirty) return
        const warn = (e: BeforeUnloadEvent) => e.preventDefault()
        window.addEventListener('beforeunload', warn)
        return () => window.removeEventListener('beforeunload', warn)
    }, [dirty])

    const reset = () => {
        setMode(null)
        setPicked({})
        setDrafts({})
    }

    const enter = async (next: Exclude<BatchMode, null>) => {
        if (mode === next) return
        if (dirty && !(await ask(leaveText))) return
        setPicked({})
        // 設定現貨價：草稿先填目前的現貨價（空白 = 沿用群友價）
        setDrafts(next === 'price' ? Object.fromEntries(items.map((i) => [i.skuId, i.shopPrice == null ? '' : String(i.shopPrice)])) : {})
        setRequestId(crypto.randomUUID())
        setMode(next)
    }

    const exit = async () => {
        if (dirty && !(await ask(leaveText))) return
        reset()
    }

    const toggle = (skuId: number) => setPicked((p) => ({ ...p, [skuId]: !p[skuId] }))
    // 全選只動傳進來的品項（目前篩出來的）：都勾了就全部取消，否則全部勾上
    const toggleAll = (targets: StockItem[]) => {
        const allOn = targets.length > 0 && targets.every((i) => picked[i.skuId])
        setPicked((p) => ({ ...p, ...Object.fromEntries(targets.map((i) => [i.skuId, !allOn])) }))
    }
    const setDraft = (skuId: number, value: string) => {
        setDrafts((d) => ({ ...d, [skuId]: value }))
        setRequestId(crypto.randomUUID())
    }

    // 現貨價存在群內現貨 API（同一盒）
    const sendPrices = async (changed: typeof prices.changed) => {
        const res = await fetch(api.replace(/\/ruten$/, '/shop'), { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ items: changed }) })
        return (await res.json()) as { success: boolean; error?: string; message?: string }
    }

    const send = async (body: object) => {
        const res = await fetch(api, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
        return (await res.json()) as { success: boolean; error?: string; message?: string }
    }

    const submit = async () => {
        if (saving) return
        if (mode === 'unlist') {
            if (pickedItems.length === 0) return
            const ok = await ask(
                `清除 ${pickedItems.length} 項的導出標記（露天掛 ${unlistTotal} ${unit}）？目前剩餘不變，之後導出會預設勾選。\n網站只改帳，露天上的賣場要自己到露天後台下架。`,
                { confirmText: '清除' }
            )
            if (!ok) return
        } else if (mode === 'restock') {
            if (restock.items.length === 0 || restock.invalid > 0) return
        } else if (mode === 'price') {
            if (prices.changed.length === 0 || prices.invalid > 0) return
        } else return

        setSaving(true)
        try {
            const data =
                mode === 'price'
                    ? await sendPrices(prices.changed)
                    : mode === 'unlist'
                    ? await send({ op: 'unlist', items: pickedItems.map((i) => ({ skuId: i.skuId })) })
                    : await send({ op: 'restock', items: restock.items, requestId })
            if (!data.success) {
                await notify(({ unlist: '清除失敗：', restock: '補貨失敗：', price: '現貨價沒有儲存：' } as const)[mode] + (data.error ?? ''))
                await onSaved() // 重新載入現在的張數；勾選與草稿保留
                return
            }
            await notify(data.message ?? (mode === 'price' ? `已更新 ${prices.changed.length} 項現貨價` : '已儲存'))
            reset()
            await onSaved()
        } catch {
            // 可能伺服器已經存了、只是回應沒收到：重新載入張數；補貨的草稿與編號保留，重送不會加兩次
            await notify('網路中斷，不確定有沒有存到。已重新載入張數，請確認後再送一次（補貨重送不會重複加）。')
            await onSaved()
        } finally {
            setSaving(false)
        }
    }

    return { mode, enter, exit, picked, toggle, toggleAll, pickedItems, unlistTotal, drafts, setDraft, restock, prices, saving, submit }
}
