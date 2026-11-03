'use client'

import { useState, useEffect } from 'react'
import Link from 'next/link'
import { useParams } from 'next/navigation'
import { getBoxStatusBadge, isBoxOrderable } from '@/lib/box-status'
import { loadMe, type Me } from '@/lib/me'
import MemberNotice from '../../member-notice'

// 取得卡盒資料與目前玩家的號碼牌（放在元件外，effect 中以 .then 更新 state）
async function loadBox(code: string): Promise<{ box: any; tickets: any[]; error: string }> {
    try {
        const res = await fetch(`/api/box/${encodeURIComponent(code)}`)
        const data = await res.json()
        if (data.success) return { box: data.box, tickets: data.tickets, error: '' }
        return { box: null, tickets: [], error: data.error }
    } catch (e) {
        console.error(e)
        return { box: null, tickets: [], error: '載入失敗，請稍後再試' }
    }
}

// 依號碼牌分組（tickets 已依號碼牌排序）：同一次送出的卡共用一個號碼牌
function groupByTicketNo(tickets: any[]) {
    const groups: { ticketNo: number; items: any[] }[] = []
    for (const t of tickets) {
        const last = groups[groups.length - 1]
        if (last && last.ticketNo === t.ticketNo) last.items.push(t)
        else groups.push({ ticketNo: t.ticketNo, items: [t] })
    }
    return groups
}

export default function BoxOrder() {
    const { code } = useParams<{ code: string }>()
    const [box, setBox] = useState<any>(null)
    const [tickets, setTickets] = useState<any[]>([])
    const [error, setError] = useState('')
    const [loading, setLoading] = useState(true)
    const [qtyMap, setQtyMap] = useState<Record<number, number>>({})
    const [submitting, setSubmitting] = useState(false)
    const [me, setMe] = useState<Me | null>(null)

    const applyResult = (result: Awaited<ReturnType<typeof loadBox>>) => {
        setBox(result.box)
        setTickets(result.tickets)
        setError(result.error)
        setLoading(false)
    }

    useEffect(() => {
        let ignore = false
        Promise.all([loadBox(code), loadMe()]).then(([result, user]) => {
            if (ignore) return
            setMe(user)
            applyResult(result)
        })
        return () => {
            ignore = true
        }
    }, [code])

    const changeQty = (skuId: number, delta: number) => {
        setQtyMap((prev) => ({ ...prev, [skuId]: Math.max(0, Math.min(99, (prev[skuId] || 0) + delta)) }))
    }

    const totalQty = Object.values(qtyMap).reduce((sum, q) => sum + q, 0)

    const isOpen = box ? isBoxOrderable(box) : false
    // 卡盒在預購期間，且玩家是管理員核准過的會員，才能填張數與送出
    const canOrder = isOpen && me?.status === 'APPROVED'
    // 管理員公布配卡結果後，依號碼牌是否配到分成兩組
    const isPublished = !!box?.allocatedAt
    const gotTickets = tickets.filter((t) => t.isAllocated)
    const missedTickets = tickets.filter((t) => !t.isAllocated)
    // 截單後玩家可申請退卡（需管理員核准）
    const canRequestReturn = !isOpen && me?.status === 'APPROVED'
    const pendingReturnCount = tickets.filter((t) => t.returnRequestedAt).length

    const handleSubmit = async () => {
        if (totalQty === 0) return
        setSubmitting(true)
        try {
            const res = await fetch('/api/order', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    boxId: box.id,
                    items: Object.entries(qtyMap)
                        .filter(([, qty]) => qty > 0)
                        .map(([skuId, qty]) => ({ skuId: Number(skuId), qty })),
                }),
            })
            const data = await res.json()
            if (data.success) {
                alert(data.message)
                setQtyMap({})
                applyResult(await loadBox(code))
            } else {
                alert('預購失敗: ' + data.error)
            }
        } catch (e) {
            console.error(e)
            alert('預購請求失敗，請確認網路狀態')
        } finally {
            setSubmitting(false)
        }
    }

    const handleCancel = async (ticket: any) => {
        if (!confirm(`確定取消號碼牌 #${ticket.ticketNo} 的「${ticket.sku.card.name} (${ticket.sku.rarity})」？\n取消後重新登記會排到最後面。`)) return
        try {
            const res = await fetch(`/api/tickets/${ticket.id}/cancel`, { method: 'POST' })
            const data = await res.json()
            if (!data.success) {
                alert('取消失敗: ' + data.error)
                return
            }
            applyResult(await loadBox(code))
        } catch (e) {
            console.error(e)
            alert('取消請求失敗，請確認網路狀態')
        }
    }

    // 申請退卡（POST）或撤回申請（DELETE）
    const handleReturn = async (ticket: any, withdraw: boolean) => {
        const label = `「${ticket.sku.card.name} (${ticket.sku.rarity})」`
        const question = withdraw
            ? `確定撤回${label}的退卡申請？`
            : `確定申請退回${label}？\n管理員核准後才會生效${ticket.isAllocated ? '，這張卡會遞補給下一位' : ''}。`
        if (!confirm(question)) return
        try {
            const res = await fetch(`/api/tickets/${ticket.id}/return`, { method: withdraw ? 'DELETE' : 'POST' })
            const data = await res.json()
            if (!data.success) {
                alert((withdraw ? '撤回失敗: ' : '申請失敗: ') + data.error)
                return
            }
            applyResult(await loadBox(code))
        } catch (e) {
            console.error(e)
            alert('請求失敗，請確認網路狀態')
        }
    }

    // 退卡按鈕：尚未申請 → 申請退卡；已申請 → 顯示審核中與撤回
    const returnAction = (t: any) => {
        if (!canRequestReturn) return null
        if (t.returnRequestedAt) {
            return (
                <span className="flex items-center gap-1 shrink-0">
                    <span className="text-amber-700 bg-amber-100 px-1.5 py-0.5 rounded">退卡審核中</span>
                    <button onClick={() => handleReturn(t, true)} className="underline text-gray-500">撤回</button>
                </span>
            )
        }
        return (
            <button
                onClick={() => handleReturn(t, false)}
                className="shrink-0 text-red-600 border border-red-200 bg-white px-2 py-0.5 rounded"
            >
                申請退卡
            </button>
        )
    }

    if (loading) return <div className="p-8 text-center text-gray-500">載入卡盒中...</div>

    if (error || !box) {
        return (
            <div className="p-8 text-center space-y-4">
                <p className="text-gray-500">{error || '找不到此卡盒'}</p>
                <Link href="/" className="text-emerald-600 underline text-sm">回到大廳</Link>
            </div>
        )
    }

    return (
        <main className="min-h-screen bg-gray-50 pb-28 text-gray-800">
            <header className="bg-emerald-600 text-white p-4 shadow-md sticky top-0 z-10 flex justify-between items-center">
                <div>
                    <h1 className="text-lg font-bold">{box.name}</h1>
                    <p className="text-xs text-emerald-100">
                        盒號 {box.code}・截單 {new Date(box.closeAt).toLocaleString()}
                    </p>
                </div>
                <Link href="/" className="text-xs bg-emerald-700 px-3 py-1.5 rounded font-medium hover:bg-emerald-800">
                    ← 大廳
                </Link>
            </header>

            <div className="max-w-md mx-auto p-4 space-y-6">
                <div className="flex items-center gap-2 text-sm">
                    <span className={`${getBoxStatusBadge(box).className} text-xs font-semibold px-2.5 py-0.5 rounded`}>
                        {getBoxStatusBadge(box).label}
                    </span>
                    <span className="text-xs text-gray-500">
                        {new Date(box.openAt).toLocaleString()} ~ {new Date(box.closeAt).toLocaleString()}
                    </span>
                </div>
                {!isOpen && (
                    <div className="bg-amber-50 border border-amber-200 text-amber-800 text-sm p-3 rounded-lg">
                        此卡盒目前不在預購期間，僅能檢視。
                    </div>
                )}
                {me?.status !== 'APPROVED' && <MemberNotice me={me} />}

                {/* 卡表與下單區 */}
                <div className="space-y-4">
                    <h3 className="font-bold text-gray-700">📦 開放預購卡表</h3>
                    {box.cards.length === 0 ? (
                        <p className="text-xs text-gray-400 text-center py-6">此卡盒尚未建立卡片。</p>
                    ) : (
                        box.cards.map((card: any) => (
                            <div key={card.id} className="bg-white p-4 rounded-xl shadow-sm flex gap-4">
                                {card.imageUrl ? (
                                    <img src={card.imageUrl} alt={card.name} className="w-16 h-22 object-cover rounded bg-gray-100" />
                                ) : (
                                    <div className="w-16 h-22 rounded bg-gray-100 shrink-0" />
                                )}
                                <div className="flex-1 space-y-2">
                                    <div>
                                        <div className="text-xs text-gray-400">{card.cardNumber}</div>
                                        <div className="font-bold">{card.name}</div>
                                    </div>
                                    {card.skus.map((sku: any) => (
                                        <div key={sku.id} className="flex justify-between items-center text-sm">
                                            <span className="text-xs bg-gray-100 border border-gray-200 px-2 py-0.5 rounded">{sku.rarity}</span>
                                            <div className="flex items-center gap-2">
                                                <button
                                                    onClick={() => changeQty(sku.id, -1)}
                                                    disabled={!canOrder || !qtyMap[sku.id]}
                                                    className="w-7 h-7 rounded bg-gray-200 font-bold disabled:opacity-40"
                                                    aria-label={`減少 ${card.name} ${sku.rarity}`}
                                                >
                                                    −
                                                </button>
                                                <span className="w-6 text-center">{qtyMap[sku.id] || 0}</span>
                                                <button
                                                    onClick={() => changeQty(sku.id, 1)}
                                                    disabled={!canOrder}
                                                    className="w-7 h-7 rounded bg-emerald-600 text-white font-bold disabled:opacity-40"
                                                    aria-label={`增加 ${card.name} ${sku.rarity}`}
                                                >
                                                    +
                                                </button>
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            </div>
                        ))
                    )}
                </div>

                {/* 我的號碼牌 */}
                <div className="bg-white p-4 rounded-xl shadow-sm border border-gray-100 space-y-3">
                    <h3 className="font-bold text-gray-700">🎟️ 我的預購與號碼牌</h3>
                    {isPublished && tickets.length > 0 ? (
                        <div className="space-y-3 text-xs">
                            <div className="bg-emerald-50 border border-emerald-200 rounded-lg p-3 text-sm">
                                配卡結果已公布：預購 {tickets.length} 張，配到{' '}
                                <strong className="text-emerald-700">{gotTickets.length}</strong> 張
                                {missedTickets.length > 0 && (
                                    <>
                                        ，<strong className="text-red-600">{missedTickets.length}</strong> 張開出數量不足、沒有配到
                                    </>
                                )}
                            </div>
                            {gotTickets.length > 0 && (
                                <div className="space-y-1.5">
                                    <div className="font-bold text-emerald-700">✅ 可以拿到的卡</div>
                                    {gotTickets.map((t) => (
                                        <div key={t.id} className="flex items-center justify-between gap-2 bg-emerald-50 p-2 rounded">
                                            <span className="flex-1">{t.sku.card.name} ({t.sku.rarity})</span>
                                            <span className="text-gray-500">#{t.ticketNo}</span>
                                            {returnAction(t)}
                                        </div>
                                    ))}
                                </div>
                            )}
                            {gotTickets.length > 0 && (
                                <p className="text-[10px] text-gray-400">
                                    不想要配到的卡可按「申請退卡」，管理員核准後會遞補給下一位。
                                    {pendingReturnCount > 0 && `目前有 ${pendingReturnCount} 張審核中。`}
                                </p>
                            )}
                            {missedTickets.length > 0 && (
                                <div className="space-y-1.5">
                                    <div className="font-bold text-red-600">❌ 已經沒有的卡</div>
                                    {missedTickets.map((t) => (
                                        <div key={t.id} className="flex justify-between bg-red-50 p-2 rounded text-gray-500">
                                            <span>{t.sku.card.name} ({t.sku.rarity})</span>
                                            <span>#{t.ticketNo}・開出 {t.sku.pulledQty ?? 0} 張</span>
                                        </div>
                                    ))}
                                </div>
                            )}
                        </div>
                    ) : tickets.length === 0 ? (
                        <p className="text-xs text-gray-400">目前尚無預購明細。</p>
                    ) : (
                        <div className="text-xs space-y-3">
                            {groupByTicketNo(tickets).map((g) => (
                                <div key={g.ticketNo} className="border border-gray-100 rounded-lg overflow-hidden">
                                    <div className="bg-blue-50 px-2 py-1 font-bold text-blue-700">
                                        號碼牌 #{g.ticketNo}・{g.items.length} 張
                                    </div>
                                    <div className="divide-y divide-gray-100">
                                        {g.items.map((t) => (
                                            <div key={t.id} className="flex items-center justify-between gap-2 p-2">
                                                <span className="flex-1">{t.sku.card.name} ({t.sku.rarity})</span>
                                                {canOrder && !t.isAllocated && (
                                                    <button
                                                        onClick={() => handleCancel(t)}
                                                        className="text-red-600 border border-red-200 bg-white px-2 py-0.5 rounded"
                                                    >
                                                        取消
                                                    </button>
                                                )}
                                                {returnAction(t)}
                                            </div>
                                        ))}
                                    </div>
                                </div>
                            ))}
                            {canOrder ? (
                                <p className="text-[10px] text-gray-400">截單前可直接取消；截單後需申請退卡，由管理員核准。</p>
                            ) : (
                                <p className="text-[10px] text-gray-400">已截單，如需退卡請按「申請退卡」，管理員核准後生效。</p>
                            )}
                        </div>
                    )}
                </div>
            </div>

            {/* 底部送出列 */}
            {canOrder && (
                <div className="fixed bottom-0 inset-x-0 bg-white border-t shadow-lg p-4">
                    <div className="max-w-md mx-auto flex items-center gap-3">
                        <span className="text-sm text-gray-600 flex-1">已選 {totalQty} 張</span>
                        <button
                            onClick={handleSubmit}
                            disabled={submitting || totalQty === 0}
                            className="bg-emerald-600 text-white px-6 py-2 rounded-lg font-bold text-sm hover:bg-emerald-700 disabled:opacity-50"
                        >
                            {submitting ? '送出中...' : '送出預購'}
                        </button>
                    </div>
                </div>
            )}
        </main>
    )
}
