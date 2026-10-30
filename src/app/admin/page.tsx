'use client'

import { useState, useEffect } from 'react'

export default function AdminPage() {
    const [boxData, setBoxData] = useState<any>(null)
    const [loading, setLoading] = useState(true)
    const [jsonInput, setJsonInput] = useState('')
    const [importing, setImporting] = useState(false)

    useEffect(() => {
        fetchAdminData()
    }, [])

    const fetchAdminData = async () => {
        try {
            const res = await fetch('/api/admin/allocate')
            const data = await res.json()
            if (data.success) {
                setBoxData(data.box)
            }
        } catch (e) {
            console.error(e)
        } finally {
            setLoading(false)
        }
    }

    // 處理後台批次匯入
    const handleBatchImport = async () => {
        if (!jsonInput.trim()) {
            alert('請先貼入 JSON 資料！')
            return
        }

        try {
            const parsedData = JSON.parse(jsonInput)
            setImporting(true)

            const res = await fetch('/api/admin/import', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    boxCode: boxData ? boxData.code : '1307',
                    cardsData: parsedData,
                }),
            })

            const data = await res.json()
            if (data.success) {
                alert(data.message)
                setJsonInput('')
                fetchAdminData() // 重新整理後台清單
            } else {
                alert('匯入失敗: ' + data.error)
            }
        } catch (e) {
            alert('JSON 格式錯誤，請檢查語法是否正確！')
        } finally {
            setImporting(false)
        }
    }

    if (loading) return <div className="p-8 text-center text-gray-500">載入管理後台中...</div>

    return (
        <main className="min-h-screen bg-gray-100 pb-12 text-gray-800">
            <header className="bg-slate-800 text-white p-4 shadow-md sticky top-0 z-10 flex justify-between items-center">
                <div>
                    <h1 className="text-lg font-bold">⚙️ 管理者配卡與後台建卡</h1>
                    <p className="text-xs text-slate-300">支援貼上 JSON 批次建卡與檢視預購需求</p>
                </div>
                <a href="/" className="text-xs bg-slate-700 px-3 py-1.5 rounded font-medium hover:bg-slate-600">
                    切換玩家前台 🃏
                </a>
            </header>

            <div className="max-w-2xl mx-auto p-4 space-y-6">
                {/* 後台批次建卡工具區塊 */}
                <div className="bg-white p-5 rounded-xl shadow-sm space-y-3 border border-slate-200">
                    <h2 className="font-bold text-sm text-slate-700">📦 貼上 JSON 批次匯入卡片 (當前盒：{boxData?.code || '1307'})</h2>
                    <p className="text-xs text-gray-500">
                        格式範例：<code className="bg-gray-100 px-1 rounded">[{"{ \"cardNumber\": \"1307-JP001\", \"name\": \"卡名\", \"imageUrl\": \"網址\", \"rarities\": [\"UR\", \"R\"] }"}]</code>
                    </p>
                    <textarea
                        rows={5}
                        value={jsonInput}
                        onChange={(e) => setJsonInput(e.target.value)}
                        placeholder="請在此貼上您的 JSON 卡表陣列..."
                        className="w-full text-xs font-mono p-3 border rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-500 bg-gray-50"
                    />
                    <button
                        onClick={handleBatchImport}
                        disabled={importing}
                        className="w-full bg-slate-800 text-white py-2 rounded-lg font-bold text-xs hover:bg-slate-900 shadow-sm disabled:opacity-50"
                    >
                        {importing ? '匯入處理中...' : '🚀 執行後台批次匯入'}
                    </button>
                </div>

                {/* 現有卡品與預購需求彙總 */}
                <div className="space-y-4">
                    <h3 className="font-bold text-gray-700">📋 目前卡盒預購需求彙總</h3>
                    {!boxData || !boxData.cards || boxData.cards.length === 0 ? (
                        <p className="text-xs text-gray-400 text-center py-6">目前尚無卡片資料，請使用上方工具匯入。</p>
                    ) : (
                        boxData.cards.map((card: any) => (
                            <div key={card.id} className="bg-white p-4 rounded-xl shadow-sm space-y-3">
                                <div className="flex items-center gap-3 border-b pb-2">
                                    <img src={card.imageUrl || ''} alt={card.name} className="w-12 h-16 object-cover rounded bg-gray-100" />
                                    <div>
                                        <span className="text-xs text-gray-400">{card.cardNumber}</span>
                                        <div className="font-bold">{card.name}</div>
                                    </div>
                                </div>

                                <div className="space-y-2">
                                    {card.skus.map((sku: any) => (
                                        <div key={sku.id} className="bg-gray-50 p-3 rounded-lg border border-gray-100 space-y-2">
                                            <div className="flex justify-between items-center">
                        <span className="text-xs font-bold bg-slate-200 px-2 py-0.5 rounded text-slate-700">
                          稀有度: {sku.rarity}
                        </span>
                                                <span className="text-xs text-gray-500 font-medium">
                          總預購需求張數: <strong className="text-emerald-600">{sku.tickets.length}</strong> 張
                        </span>
                                            </div>

                                            <div className="text-xs space-y-1">
                                                {sku.tickets.length === 0 ? (
                                                    <span className="text-gray-400 italic">目前無人預定此品項</span>
                                                ) : (
                                                    <div className="flex flex-wrap gap-1.5 pt-1">
                                                        {sku.tickets.map((t: any) => (
                                                            <span key={t.id} className="bg-white border border-gray-200 px-2 py-1 rounded shadow-2xs">
                                {t.order.user.groupNickname || t.order.user.lineDisplayName} <strong className="text-blue-600">#{t.id}</strong>
                              </span>
                                                        ))}
                                                    </div>
                                                )}
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            </div>
                        ))
                    )}
                </div>
            </div>
        </main>
    )
}