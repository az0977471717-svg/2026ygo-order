'use client'

import { useState } from 'react'
import Link from 'next/link'
import { CodeTag } from '@/app/_components/code-tag'
import type { LobbyBoxSale } from '@/lib/box-preorder/player-view'

// 大廳的「整盒預購」區：全團已喊幾盒、目前每盒價、再幾盒降到下一階（即時資料，GET /api/lobby/box-preorders）
// 點卡片直接進卡盒頁的整盒預購分頁（#box）；有卡盒封面圖時右側顯示直式原圖縮圖

const money = (n: number) => `$${n.toLocaleString('zh-TW')}`
const fmtClose = (iso: string | null) => (iso ? new Date(iso).toLocaleString('zh-TW', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }) : '')

export async function loadLobbyBoxSales(): Promise<LobbyBoxSale[]> {
    try {
        const d = await (await fetch('/api/lobby/box-preorders')).json()
        return d.success ? d.boxes : []
    } catch (e) {
        console.error(e)
        return []
    }
}

export default function LobbyBoxPreorders({ boxes }: { boxes: LobbyBoxSale[] }) {
    const [broken, setBroken] = useState<Set<string>>(() => new Set())
    if (boxes.length === 0) return null
    const markBroken = (url: string) => setBroken((prev) => (prev.has(url) ? prev : new Set(prev).add(url)))

    return (
        <section id="section-BOX" className="space-y-3">
            <h2 className="flex items-center gap-2 text-sm font-bold text-gray-700 pt-2 px-1">
                <span className="w-2.5 h-2.5 rounded-full bg-amber-500" />
                整盒預購
                <span className="text-xs font-normal text-gray-600">{boxes.length}</span>
            </h2>
            {boxes.map((b) => {
                const open = b.phase === 'OPEN'
                // 進度條：目前盒數 / 下一階門檻（已經是最低一階就滿格）
                const pct = b.next ? Math.min(100, Math.round((b.total / b.next.minBoxes) * 100)) : 100
                const cover = b.coverImageUrl && !broken.has(b.coverImageUrl) ? b.coverImageUrl : null
                return (
                    <div key={b.code} className="bg-white p-4 rounded-2xl shadow-sm border border-gray-200 space-y-3">
                        <div className="flex items-center justify-between gap-2">
                            <span className={`text-[11px] font-bold px-2 py-0.5 rounded-md ${open ? 'bg-amber-100 text-amber-800' : 'bg-gray-100 text-gray-600'}`}>
                                {open ? `整盒預購・${fmtClose(b.closeAt)} 叫貨` : '已叫貨・等到貨'}
                            </span>
                            <CodeTag code={b.code} className="text-gray-600" />
                        </div>
                        <div className="flex items-center gap-3">
                            <div className="flex-1 min-w-0 space-y-2">
                                <h3 className="text-lg font-bold leading-snug">{b.name}</h3>
                                <p className="text-sm">
                                    全團 <strong>{b.total}</strong> 盒・每盒 <strong>{money(b.groupPrice)}</strong>
                                </p>
                                {open && b.tiers.length > 0 && (
                                    <div className="space-y-1">
                                        <div className="h-2 rounded-full bg-gray-200 overflow-hidden" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
                                            <div className="h-full bg-amber-500" style={{ width: `${pct}%` }} />
                                        </div>
                                        <p className="text-xs text-gray-600">{b.next ? `再 ${b.next.need} 盒降到 ${money(b.next.unitPrice)}` : '已達最低價'}</p>
                                    </div>
                                )}
                            </div>
                            {cover && (
                                <div className="w-[62px] h-[104px] shrink-0 rounded-lg border border-gray-200 bg-white overflow-hidden shadow-sm">
                                    {/* 封面圖在 R2 外部網址，不走 next/image 圖片優化 */}
                                    {/* eslint-disable-next-line @next/next/no-img-element */}
                                    <img
                                        src={cover}
                                        alt={`${b.name} 封面`}
                                        loading="lazy"
                                        onError={() => markBroken(cover)}
                                        className="w-full h-full object-cover"
                                    />
                                </div>
                            )}
                        </div>
                        <Link
                            href={`/box/${encodeURIComponent(b.code)}#box`}
                            className={`block text-center py-2.5 rounded-xl font-bold text-sm ${open ? 'bg-emerald-700 text-white hover:bg-emerald-800' : 'border-2 border-gray-300 text-gray-600 hover:bg-gray-50'}`}
                        >
                            {open ? '去喊整盒' : '查看整盒預購'}
                        </Link>
                    </div>
                )
            })}
        </section>
    )
}
