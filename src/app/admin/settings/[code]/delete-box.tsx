'use client'

// 設定頁最下面的「刪除這個型錄 / 周邊型錄」（平常收起來，網址 #delete 會展開）；規則見 lib/box/box-delete
// - 只是卡表匯錯：引導到卡片管理清空重匯，不用刪型錄
// - 沒有訂單：輸入代號（周邊型錄輸入名稱）確認後刪
// - 有訂單、沒定版：列出會一起刪掉的群友與號碼牌；先下載訂單資料或勾「不需要保留」，再勾「了解會一起消失」才能刪
// - 有訂單、已定版：不能刪，只能封存（給封存的路）

import { useEffect, useState } from 'react'
import type { BoxOrderSummary } from '@/lib/box/box-delete'

type Props = {
    code: string
    name: string
    itemMode: boolean
    cardCount: number
    orderCount: number
    rutenExported?: { items: number; qty: number } | null
    open: boolean
    locked: boolean
    busy: boolean
    onToggle: () => void
    onDelete: (confirm: string, withOrders: boolean) => void
    onJumpManage: () => void
    onJumpArchive: () => void
}

export default function DeleteBox(p: Props) {
    const [confirm, setConfirm] = useState('')
    const [summary, setSummary] = useState<BoxOrderSummary | null>(null)
    const [loadError, setLoadError] = useState('')
    const [downloaded, setDownloaded] = useState(false)
    const [noKeep, setNoKeep] = useState(false)
    const [understood, setUnderstood] = useState(false)
    const target = p.itemMode ? p.name.trim() : p.code
    const label = p.itemMode ? '周邊型錄' : '型錄'
    const hasOrders = p.orderCount > 0

    // 有訂單才去查會一起刪掉的內容（展開時查一次）
    useEffect(() => {
        if (!p.open || !hasOrders) return
        let ignore = false
        fetch(`/api/admin/boxes/${encodeURIComponent(p.code)}/delete-preview`)
            .then((r) => r.json())
            .then((d) => {
                if (ignore) return
                if (d.success) setSummary(d.summary)
                else setLoadError(d.error ?? '讀取失敗')
            })
            .catch(() => !ignore && setLoadError('讀取失敗，請確認網路狀態'))
        return () => {
            ignore = true
        }
    }, [p.open, hasOrders, p.code])

    const confirmed = confirm.trim() === target
    const canDelete = confirmed && (!hasOrders || (summary !== null && !summary.priceLocked && (downloaded || noKeep) && understood))

    return (
        <fieldset id="delete" disabled={p.locked} className="min-w-0 scroll-mt-32 space-y-2">
            <button type="button" onClick={p.onToggle} aria-expanded={p.open} className="w-full text-center text-xs text-gray-500">
                建錯{label}了？
                <span className="underline">
                    刪除這個{label} {p.locked ? '（暫停中）' : p.open ? '▴' : '▾'}
                </span>
            </button>
            {p.open && (
                <div className="bg-white rounded-xl shadow-sm border border-red-200 px-5 py-4 space-y-3">
                    <h2 className="font-bold text-sm text-red-700">🗑️ 刪除這個{label}</h2>

                    {!p.itemMode && (
                        <p className="text-xs bg-slate-50 rounded-lg px-3 py-2 text-slate-600">
                            只是卡表匯錯的話，不用刪型錄：到
                            <button type="button" onClick={p.onJumpManage} className="underline font-bold text-sky-700 mx-0.5">
                                卡片管理
                            </button>
                            用「全選目前列表 → 刪除已選」清空卡表，再重新匯入。
                        </p>
                    )}

                    {hasOrders && !summary && !loadError && <p className="text-xs text-gray-400">讀取這盒的訂單中…</p>}
                    {loadError && <p className="text-xs text-red-600">{loadError}</p>}

                    {hasOrders && summary?.priceLocked ? (
                        <p className="text-xs text-gray-600">
                            已有 {summary.orders} 位群友下過單，而且<strong>價格已定版</strong>（帳已經算出來，群友可能已結帳），不能刪除。不再賣了請
                            <button type="button" onClick={p.onJumpArchive} className="underline font-bold text-sky-700 mx-0.5">
                                封存這盒
                            </button>
                            。
                        </p>
                    ) : (
                        (!hasOrders || summary) && (
                            <>
                                <p className="text-xs text-gray-500">
                                    {p.itemMode
                                        ? `連同 ${p.cardCount} 項商品、圖片與露天上架紀錄一起永久刪除，無法復原。`
                                        : `連同 ${p.cardCount} 張卡、卡圖、這盒的販售（預購、露天上架）一起永久刪除，無法復原。`}
                                </p>
                                {summary && (
                                    <div className="text-xs bg-red-50 border border-red-300 text-red-800 rounded-lg px-3 py-2 space-y-1">
                                        <p className="font-bold">⚠️ 這盒有群友訂單，會一起永久刪除：</p>
                                        <p>
                                            {summary.orders} 位群友（{summary.players.slice(0, 10).join('、')}
                                            {summary.players.length > 10 ? '…' : ''}）・{summary.tickets} 張號碼牌
                                            {summary.pendingReturns > 0 && `・${summary.pendingReturns} 筆退卡申請`}
                                            {summary.adjustments > 0 && `・${summary.adjustments} 筆補退款`}
                                        </p>
                                        <p>群友「我的訂單」裡也會一起消失，無法復原。操作紀錄會留下這次刪除的摘要。</p>
                                    </div>
                                )}
                                {(p.rutenExported?.items ?? 0) > 0 && (
                                    <p className="text-xs bg-red-50 border border-red-300 text-red-800 rounded-lg px-3 py-2">
                                        ⚠️ 曾導出過 <strong>{p.rutenExported!.items} 項・{p.rutenExported!.qty} {p.itemMode ? '件' : '張'}</strong>到露天。
                                        <strong>露天上的商品不會一起下架</strong>，刪掉後這裡就查不到導出紀錄和露天照片，請先到露天處理好再刪。
                                    </p>
                                )}

                                {summary && (
                                    <div className="space-y-2">
                                        <a
                                            href={`/api/admin/boxes/${encodeURIComponent(p.code)}/orders-export`}
                                            download
                                            onClick={() => setDownloaded(true)}
                                            className="block w-full text-center border border-slate-300 bg-white rounded-lg py-2 text-xs font-bold text-slate-700 hover:bg-slate-50"
                                        >
                                            ⬇ 下載這盒的訂單資料（CSV）{downloaded && ' ✓ 已下載'}
                                        </a>
                                        {!downloaded && (
                                            <label className="flex items-center gap-2 text-xs text-gray-600">
                                                <input type="checkbox" checked={noKeep} onChange={(e) => setNoKeep(e.target.checked)} className="w-4 h-4" />
                                                不需要保留這些資料
                                            </label>
                                        )}
                                    </div>
                                )}

                                <p className="text-xs text-gray-500">
                                    請輸入{p.itemMode ? '型錄名稱' : '代號'} <strong>{target}</strong> 確認。
                                </p>
                                <input
                                    value={confirm}
                                    onChange={(e) => setConfirm(e.target.value)}
                                    placeholder={target}
                                    aria-label={p.itemMode ? '輸入型錄名稱確認刪除' : '輸入代號確認刪除型錄'}
                                    className="w-full text-sm border border-red-200 rounded-lg px-2 py-1.5"
                                />
                                {summary && (
                                    <label className="flex items-center gap-2 text-xs text-red-800 font-bold">
                                        <input type="checkbox" checked={understood} onChange={(e) => setUnderstood(e.target.checked)} className="w-4 h-4" />
                                        我了解這些群友的訂單會一起消失，無法復原
                                    </label>
                                )}
                                <button
                                    type="button"
                                    onClick={() => p.onDelete(confirm.trim(), hasOrders)}
                                    disabled={p.busy || !canDelete}
                                    className="w-full bg-red-600 text-white py-2 rounded-lg font-bold text-xs disabled:opacity-40"
                                >
                                    {hasOrders ? '連同訂單永久刪除' : '永久刪除'}
                                </button>
                            </>
                        )
                    )}
                </div>
            )}
        </fieldset>
    )
}
