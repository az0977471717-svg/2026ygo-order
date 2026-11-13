'use client'

import { useEffect, useState } from 'react'
import { useParams } from 'next/navigation'

// 分卡分組連結（免登入、唯讀）：開盒當天給幫忙分卡的人
// 只列這組群友（#編號 範圍）配到的卡；每位群友的卡依卡號排序，照桌上卡號排列一次拿完
// 管理員重新分組或停用後，這個連結就失效

type Item = { cardNumber: string; name: string; rarity: string; qty: number; pending: number }
type Member = { no: number; name: string; qty: number; items: Item[] }
type Data = {
    box: { code: string; name: string } | null
    groupNo: number
    groupCount: number
    firstNo: number
    lastNo: number
    expiresAt: string
    members: Member[]
}

export default function PickView() {
    const { token } = useParams<{ token: string }>()
    const [data, setData] = useState<Data | null>(null)
    const [error, setError] = useState('')

    useEffect(() => {
        let ignore = false
        fetch(`/api/pick/${encodeURIComponent(token)}`, { cache: 'no-store' })
            .then((res) => res.json())
            .then((d) => {
                if (ignore) return
                if (d.success) setData(d)
                else setError(d.error)
            })
            .catch(() => !ignore && setError('載入失敗，請確認網路狀態後重新整理'))
        return () => {
            ignore = true
        }
    }, [token])

    if (error) {
        return (
            <main className="min-h-screen flex items-center justify-center bg-gray-100 p-6">
                <p className="text-sm text-gray-600 text-center">{error}</p>
            </main>
        )
    }
    if (!data) return <div className="p-8 text-center text-gray-500">載入分卡清單中...</div>

    const totalQty = data.members.reduce((sum, m) => sum + m.qty, 0)

    return (
        <main className="min-h-screen bg-gray-100 pb-12 text-gray-800">
            <header className="bg-slate-800 text-white p-4 shadow-md sticky top-0 z-10 typing-static">
                <h1 className="text-lg font-bold">
                    📋 {data.box?.code} 第 {data.groupNo} 組
                    <span className="text-sm font-normal text-slate-300">（共 {data.groupCount} 組）</span>
                </h1>
                <p className="text-xs text-slate-300">
                    #{data.firstNo}～#{data.lastNo}・{data.members.length} 位・{totalQty} 張・有效到{' '}
                    {new Date(data.expiresAt).toLocaleString()}
                </p>
            </header>

            <div className="max-w-2xl mx-auto p-4 space-y-3">
                <p className="text-[11px] text-gray-500 px-1">
                    每位群友的卡依卡號排序，同一張卡合併成「× 張數」。<span className="text-amber-700">↩ 退卡審核中</span>的卡先不要給，問管理員。
                </p>
                {data.members.length === 0 && <p className="text-xs text-gray-400 text-center py-6">這組目前沒有要分的卡。</p>}
                {data.members.map((m) => (
                    <section key={m.no} className="bg-white rounded-xl shadow-sm border border-slate-200">
                        <div className="flex items-center justify-between gap-2 px-4 py-2.5 border-b">
                            <span className="font-bold min-w-0 truncate">
                                <span className="text-blue-700 font-black mr-2">#{m.no}</span>
                                {m.name}
                            </span>
                            <span className="text-xs text-gray-500 shrink-0">
                                <strong className="text-emerald-700 text-base">{m.qty}</strong> 張
                            </span>
                        </div>
                        <div className="divide-y divide-gray-100 text-sm">
                            {m.items.map((i) => (
                                <div key={`${i.cardNumber}-${i.rarity}`} className="flex items-center gap-2 px-4 py-2">
                                    <span className="text-xs text-gray-500 w-28 shrink-0">{i.cardNumber}</span>
                                    <span className="flex-1 min-w-0 truncate">
                                        {i.name}
                                        {i.pending > 0 && <span className="ml-1 text-amber-700 text-xs">↩{i.pending}</span>}
                                    </span>
                                    <span className="shrink-0 text-xs bg-slate-100 px-1.5 rounded">{i.rarity}</span>
                                    <span className="shrink-0 w-10 text-right font-bold">× {i.qty}</span>
                                </div>
                            ))}
                        </div>
                    </section>
                ))}
            </div>
        </main>
    )
}
