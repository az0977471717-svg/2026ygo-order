'use client'

import { useEffect, useState } from 'react'
import { useParams } from 'next/navigation'
import AdminHeader, { adminHome } from '../../admin-header'

// 退卡申請審核：玩家截單後申請退卡，核准後才生效
// 已配到的卡核准退回後，會自動遞補給同品項下一位號碼牌（跳過退卡的本人）

async function loadReturns(code: string): Promise<{ boxName: string; requests: any[]; error: string }> {
    try {
        const res = await fetch(`/api/admin/boxes/${encodeURIComponent(code)}/returns`)
        const data = await res.json()
        if (data.success) return { boxName: data.box.name, requests: data.requests, error: '' }
        return { boxName: '', requests: [], error: data.error }
    } catch (e) {
        console.error(e)
        return { boxName: '', requests: [], error: '載入失敗，請稍後再試' }
    }
}

export default function Returns() {
    const { code } = useParams<{ code: string }>()
    const [result, setResult] = useState<Awaited<ReturnType<typeof loadReturns>> | null>(null)
    const [busyId, setBusyId] = useState<number | null>(null)

    useEffect(() => {
        let ignore = false
        loadReturns(code).then((r) => {
            if (!ignore) setResult(r)
        })
        return () => {
            ignore = true
        }
    }, [code])

    const handleReview = async (r: any, approve: boolean) => {
        const action = approve ? '核准' : '駁回'
        if (!confirm(`確定${action} ${r.userName} 號碼牌 #${r.ticketNo}「${r.label}」的退卡申請？`)) return
        setBusyId(r.id)
        try {
            const res = await fetch(`/api/admin/tickets/${r.id}/return`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ approve }),
            })
            const data = await res.json()
            alert(data.success ? data.message : `${action}失敗: ${data.error}`)
            setResult(await loadReturns(code))
        } catch (e) {
            console.error(e)
            alert('請求失敗，請確認伺服器狀態')
        } finally {
            setBusyId(null)
        }
    }

    if (!result) return <div className="p-8 text-center text-gray-500">載入退卡申請中...</div>

    return (
        <main className="min-h-screen bg-gray-100 pb-12 text-gray-800">
            <AdminHeader
                title="↩️ 退卡申請"
                subtitle={`${code}${result.boxName ? ` ${result.boxName}` : ''}`}
                backHref={adminHome(code)}
            />

            <div className="max-w-2xl mx-auto p-4 space-y-3">
                {result.error ? (
                    <div className="bg-red-50 border border-red-200 text-red-700 text-sm p-3 rounded-lg">{result.error}</div>
                ) : (
                    <>
                        <p className="text-xs text-gray-500">
                            核准後才生效；已配到的卡核准退回後，會自動遞補給同品項下一位號碼牌（跳過退卡的本人），沒有其他人排隊則成為剩卡。
                        </p>
                        <div className="bg-white rounded-xl shadow-sm border border-slate-200 divide-y">
                            {result.requests.length === 0 ? (
                                <p className="text-xs text-gray-400 text-center py-6">目前沒有待審核的退卡申請。</p>
                            ) : (
                                result.requests.map((r) => (
                                    <div key={r.id} className="p-3 flex flex-wrap items-center gap-2 text-xs">
                                        <div className="flex-1 min-w-40">
                                            <div>
                                                <strong>{r.userName}</strong>
                                                <span className="ml-1 text-blue-600 font-bold">#{r.ticketNo}</span>
                                                {r.isAllocated && <span className="ml-1 bg-emerald-100 text-emerald-800 px-1.5 rounded">已配到</span>}
                                            </div>
                                            <div className="text-gray-600">{r.label}</div>
                                            <div className="text-[10px] text-gray-400">申請於 {new Date(r.requestedAt).toLocaleString()}</div>
                                        </div>
                                        <button
                                            onClick={() => handleReview(r, true)}
                                            disabled={busyId !== null}
                                            className="bg-emerald-600 text-white px-3 py-1 rounded font-bold disabled:opacity-50"
                                        >
                                            核准
                                        </button>
                                        <button
                                            onClick={() => handleReview(r, false)}
                                            disabled={busyId !== null}
                                            className="bg-red-50 text-red-700 border border-red-200 px-3 py-1 rounded disabled:opacity-50"
                                        >
                                            駁回
                                        </button>
                                    </div>
                                ))
                            )}
                        </div>
                    </>
                )}
            </div>
        </main>
    )
}
