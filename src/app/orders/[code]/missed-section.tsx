import { useState } from 'react'
import type { SkuGroup } from '@/lib/order/my-order-rules'
import { QtyChangeNotes, type QtyChange } from './change-notes'

// 配卡公布後：沒配到的卡（不計費），可收合；有開出張數調整的附上說明

export type MissedGroup = SkuGroup & { missed: SkuGroup['tickets'] }

export default function MissedSection({ groups, qtyChanges }: { groups: MissedGroup[]; qtyChanges: QtyChange[] }) {
    const [open, setOpen] = useState(false)
    if (groups.length === 0) return null
    const missedQty = groups.reduce((sum, g) => sum + g.missed.length, 0)
    const changesOf = (skuId: number) => qtyChanges.filter((c) => c.skuId === skuId)

    return (
        <section className="bg-white rounded-xl shadow-sm border border-gray-100">
            <button onClick={() => setOpen((v) => !v)} aria-expanded={open} className="w-full flex justify-between px-4 py-3 text-sm text-gray-500">
                <span>
                    ❌ 沒配到的卡（{missedQty} 張，不計費）
                    {groups.some((g) => changesOf(g.skuId).length > 0) && <span className="ml-1 text-amber-700">・有開出張數調整說明</span>}
                </span>
                <span>{open ? '收合 ▲' : '展開 ▼'}</span>
            </button>
            {open && (
                <div className="divide-y border-t text-xs text-gray-500">
                    {groups.map((g) => (
                        <div key={g.skuId} className="px-4 py-1.5 space-y-1">
                            <div className="flex justify-between gap-2">
                                <span className="min-w-0 truncate">
                                    {g.name}（{g.rarity}）× {g.missed.length}
                                </span>
                                <span className="shrink-0">開出 {g.pulledQty ?? 0} 張</span>
                            </div>
                            <QtyChangeNotes changes={changesOf(g.skuId)} />
                        </div>
                    ))}
                </div>
            )}
        </section>
    )
}
