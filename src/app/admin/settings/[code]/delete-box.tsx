'use client'

// 設定頁最下面的「刪除這個型錄 / 周邊型錄」（平常收起來，網址 #delete 會展開）；規則見 lib/box/box-delete
// - 只是卡表匯錯：引導到卡片管理清空重匯，不用刪型錄
// - 沒有訂單：輸入代號（周邊型錄輸入名稱）確認後刪
// - 有訂單、沒定版沒結帳：列出會一起刪掉的群友與號碼牌；先下載訂單資料或勾「不需要保留」，再勾「了解會一起消失」才能刪
// - 已定版＋有訂單、有人結帳、有未結清補退款、或上過露天（needsForceDelete）：建議封存；
//   測試資料可以展開「仍要永久刪除」強制刪除（只限管理員）：紅框列出完整影響，有訂單時一定要先下載 CSV，
//   填原因＋輸入代號＋勾選確認才解鎖；被安全閥擋下（未結清補退款、已結帳超過 3 位）時只說明原因、不給刪
// 展開就查 delete-preview（沒有訂單、只有露天張數的型錄也要看到警告）

import { useEffect, useState } from 'react'
import type { BoxOrderSummary } from '@/lib/box/box-delete'

export type DeleteRequest = { confirm: string; withOrders: boolean; force: boolean; reason: string }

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
    onDelete: (req: DeleteRequest) => void
    onJumpManage: () => void
    onJumpArchive: () => void
}

type Preview = { summary: BoxOrderSummary; force: { needed: boolean; block: string | null } }

const money = (n: number) => `$${n.toLocaleString('zh-TW')}`

export default function DeleteBox(p: Props) {
    const [confirm, setConfirm] = useState('')
    const [preview, setPreview] = useState<Preview | null>(null)
    const [loadError, setLoadError] = useState('')
    const [downloaded, setDownloaded] = useState(false)
    const [noKeep, setNoKeep] = useState(false)
    const [understood, setUnderstood] = useState(false)
    const [forceOpen, setForceOpen] = useState(false)
    const [reason, setReason] = useState('')
    const target = p.itemMode ? p.name.trim() : p.code
    const label = p.itemMode ? '周邊型錄' : '型錄'
    const unit = p.itemMode ? '件' : '張'

    // 展開時查一次會一起刪掉的內容與要不要強制刪除
    useEffect(() => {
        if (!p.open) return
        let ignore = false
        fetch(`/api/admin/boxes/${encodeURIComponent(p.code)}/delete-preview`)
            .then((r) => r.json())
            .then((d) => {
                if (ignore) return
                if (d.success) setPreview({ summary: d.summary, force: d.force })
                else setLoadError(d.error ?? '讀取失敗')
            })
            .catch(() => !ignore && setLoadError('讀取失敗，請確認網路狀態'))
        return () => {
            ignore = true
        }
    }, [p.open, p.code])

    const summary = preview?.summary ?? null
    const hasOrders = (summary?.orders ?? p.orderCount) > 0
    const confirmed = confirm.trim() === target
    const csvLink = (
        <a
            href={`/api/admin/boxes/${encodeURIComponent(p.code)}/orders-export`}
            download
            onClick={() => setDownloaded(true)}
            className="block w-full text-center border border-slate-300 bg-white rounded-lg py-2 text-xs font-bold text-slate-700 hover:bg-slate-50"
        >
            ⬇ 下載這盒的訂單資料（CSV）{downloaded && ' ✓ 已下載'}
        </a>
    )
    const confirmInput = (
        <>
            <p className="text-xs text-gray-500">
                請輸入{p.itemMode ? '型錄名稱' : '代號'} <strong>{target}</strong> 確認。
            </p>
            <input
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                placeholder={target}
                aria-label={p.itemMode ? '輸入型錄名稱確認刪除' : '輸入代號確認刪除型錄'}
                className="w-full text-base sm:text-sm border border-red-200 rounded-lg px-2 py-1.5"
            />
        </>
    )

    // 強制刪除：有訂單一定要先下載 CSV（沒有「不需要保留」）、原因必填
    const canForce = !!preview?.force.needed && !preview.force.block && confirmed && !!reason.trim() && understood && (!hasOrders || downloaded)
    const canDelete = confirmed && (!hasOrders || (summary !== null && (downloaded || noKeep) && understood))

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

                    {!preview && !loadError && <p className="text-xs text-gray-400">讀取這個{label}的資料中…</p>}
                    {loadError && <p className="text-xs text-red-600">{loadError}</p>}

                    {preview && summary && preview.force.needed && (
                        <>
                            <p className="text-xs text-gray-600">
                                這個{label}
                                {[
                                    summary.priceLocked && summary.orders > 0 && '已定版、有群友訂單',
                                    summary.checkedOutPlayers > 0 && `有 ${summary.checkedOutPlayers} 位群友結帳`,
                                    summary.openAdjustments > 0 && `有 ${summary.openAdjustments} 筆退款／補收沒結清`,
                                    summary.rutenItems > 0 && `有 ${summary.rutenItems} 個品項上過露天`,
                                ]
                                    .filter(Boolean)
                                    .join('、')}
                                ，建議
                                <button type="button" onClick={p.onJumpArchive} className="underline font-bold text-sky-700 mx-0.5">
                                    封存這盒
                                </button>
                                ，紀錄會保留。
                            </p>
                            {preview.force.block ? (
                                <p className="text-xs bg-slate-100 text-slate-700 rounded-lg px-3 py-2">⛔ 不能強制刪除：{preview.force.block}</p>
                            ) : (
                                <>
                                    <button
                                        type="button"
                                        onClick={() => setForceOpen((v) => !v)}
                                        aria-expanded={forceOpen}
                                        className="text-xs text-red-700 underline"
                                    >
                                        這是測試資料，仍要永久刪除 {forceOpen ? '▴' : '▾'}
                                    </button>
                                    {forceOpen && (
                                        <div className="space-y-2">
                                            <div className="text-xs bg-red-50 border border-red-300 text-red-800 rounded-lg px-3 py-2 space-y-1">
                                                <p className="font-bold">⚠️ 會一起永久刪除，無法復原：</p>
                                                <ul className="list-disc pl-4 space-y-0.5">
                                                    <li>
                                                        {p.cardCount} {p.itemMode ? '項商品' : '張卡'}、圖片、預購與群內現貨
                                                    </li>
                                                    {summary.orders > 0 && (
                                                        <li>
                                                            群友訂單：{summary.orders} 位（{summary.players.slice(0, 10).join('、')}
                                                            {summary.players.length > 10 ? '…' : ''}）・{summary.tickets} 張號碼牌
                                                            {summary.pendingReturns > 0 && `・${summary.pendingReturns} 筆退卡申請`}
                                                        </li>
                                                    )}
                                                    <li>
                                                        已結帳 {summary.checkedOutPlayers} 位・共 {money(summary.checkedOutTotal)}
                                                    </li>
                                                    <li>
                                                        露天掛著 {summary.rutenListedQty} {unit}・露天已賣 {summary.rutenSoldQty} {unit}
                                                    </li>
                                                    <li>補退款 {summary.adjustments} 筆（都已結清）</li>
                                                </ul>
                                                {summary.rutenItems > 0 && (
                                                    <p className="font-bold">⚠️ 露天上的賣場不會一起下架，請自己到露天處理。</p>
                                                )}
                                                <p>{summary.orders > 0 && '群友「我的訂單」裡也會一起消失。'}操作紀錄會留下原因與這次刪除的摘要。</p>
                                            </div>
                                            {hasOrders && csvLink}
                                            <label className="block space-y-1 text-xs text-gray-600">
                                                <span>刪除原因（必填，寫進操作紀錄）</span>
                                                <input
                                                    value={reason}
                                                    onChange={(e) => setReason(e.target.value)}
                                                    maxLength={200}
                                                    placeholder="例如：測試用的盒子，12/23 清掉"
                                                    className="w-full text-base sm:text-sm border border-red-200 rounded-lg px-2 py-1.5"
                                                />
                                            </label>
                                            {confirmInput}
                                            <label className="flex items-center gap-2 text-xs text-red-800 font-bold">
                                                <input type="checkbox" checked={understood} onChange={(e) => setUnderstood(e.target.checked)} className="w-4 h-4" />
                                                我了解這些資料會永久刪除，無法復原
                                            </label>
                                            {hasOrders && !downloaded && <p className="text-[11px] text-red-700">有群友訂單：請先下載訂單資料（CSV）備份。</p>}
                                            <button
                                                type="button"
                                                onClick={() => p.onDelete({ confirm: confirm.trim(), withOrders: hasOrders, force: true, reason: reason.trim() })}
                                                disabled={p.busy || !canForce}
                                                className="w-full bg-red-600 text-white py-2 rounded-lg font-bold text-xs disabled:opacity-40"
                                            >
                                                強制永久刪除
                                            </button>
                                        </div>
                                    )}
                                </>
                            )}
                        </>
                    )}

                    {preview && summary && !preview.force.needed && (
                        <>
                            <p className="text-xs text-gray-500">
                                {p.itemMode
                                    ? `連同 ${p.cardCount} 項商品、圖片一起永久刪除，無法復原。`
                                    : `連同 ${p.cardCount} 張卡、卡圖、這盒的販售一起永久刪除，無法復原。`}
                            </p>
                            {hasOrders && (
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
                            {hasOrders && (
                                <div className="space-y-2">
                                    {csvLink}
                                    {!downloaded && (
                                        <label className="flex items-center gap-2 text-xs text-gray-600">
                                            <input type="checkbox" checked={noKeep} onChange={(e) => setNoKeep(e.target.checked)} className="w-4 h-4" />
                                            不需要保留這些資料
                                        </label>
                                    )}
                                </div>
                            )}
                            {confirmInput}
                            {hasOrders && (
                                <label className="flex items-center gap-2 text-xs text-red-800 font-bold">
                                    <input type="checkbox" checked={understood} onChange={(e) => setUnderstood(e.target.checked)} className="w-4 h-4" />
                                    我了解這些群友的訂單會一起消失，無法復原
                                </label>
                            )}
                            <button
                                type="button"
                                onClick={() => p.onDelete({ confirm: confirm.trim(), withOrders: hasOrders, force: false, reason: '' })}
                                disabled={p.busy || !canDelete}
                                className="w-full bg-red-600 text-white py-2 rounded-lg font-bold text-xs disabled:opacity-40"
                            >
                                {hasOrders ? '連同訂單永久刪除' : '永久刪除'}
                            </button>
                        </>
                    )}
                </div>
            )}
        </fieldset>
    )
}
