'use client'

import Link from 'next/link'
import { useState } from 'react'
import CatalogForm from './catalog-form'
import { filterCatalog, startStep, type CatalogBox } from './wizard-rules'

// 第一步：選卡盒
// - 上方搜尋型錄裡的卡盒（代號或名稱）；還沒有販售的可以選，已經在賣的（目前一盒一次販售）只能到卡盒設定管理
// - 型錄沒有：「加入新的卡盒」，從 wiki 帶入或手動填（其他卡牌、周邊）
const saleLabel = (sale: NonNullable<CatalogBox['sale']>) =>
    sale.status === 'ARCHIVED' ? '已結團' : sale.kind === 'STOCK' ? '直接上露天中' : sale.status === 'DRAFT' ? '開團準備中' : '開團中'

export default function StepBox({
    boxes,
    onPick,
    onCreated,
}: {
    boxes: CatalogBox[] | null
    onPick: (box: CatalogBox) => void
    onCreated: (box: { code: string; name: string }, wikiUrl: string | null) => void
}) {
    const [query, setQuery] = useState('')
    const [adding, setAdding] = useState(false)

    if (adding) return <CatalogForm initialQuery={query} onCreated={onCreated} onCancel={() => setAdding(false)} />

    // 還沒在賣、可以選的排前面（同組維持發售日新到舊）
    const shown = boxes ? [...filterCatalog(boxes, query)].sort((a, b) => Number(!!a.sale) - Number(!!b.sale)) : []
    return (
        <div className="space-y-3">
            <div className="space-y-1">
                <label htmlFor="box-query" className="text-sm font-bold">
                    要賣哪一盒？
                </label>
                <input
                    id="box-query"
                    type="search"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="卡號開頭（例 RV02）或卡盒名稱"
                    autoFocus
                    className="w-full text-sm border rounded-lg px-3 py-2.5 bg-white"
                />
            </div>

            <section className="space-y-2">
                <h2 className="text-xs font-bold text-gray-500">型錄裡的卡盒</h2>
                {boxes === null && <p className="text-sm text-gray-500">載入中...</p>}
                {boxes && shown.length === 0 && <p className="text-sm text-gray-500">{query.trim() ? '型錄裡沒有符合的卡盒' : '型錄還是空的'}</p>}
                <ul className="space-y-2">
                    {shown.map((b) => {
                        const taken = startStep(b) === 'taken'
                        const info = (
                            <div className="flex-1 min-w-0">
                                <p className="font-bold text-sm truncate">
                                    {b.code} {b.name}
                                </p>
                                <p className="text-xs text-gray-500">
                                    {b.cardCount > 0 ? `卡表 ${b.cardCount} 張・${b.skuCount} 個品項${b.imageCount > 0 ? '・有卡圖' : ''}` : '還沒有卡表'}
                                </p>
                            </div>
                        )
                        return (
                            <li key={b.code}>
                                {taken ? (
                                    <div className="bg-white rounded-xl p-3 flex items-center gap-3 shadow-sm opacity-80">
                                        {info}
                                        <span className="shrink-0 text-[11px] px-2 py-0.5 rounded-full bg-gray-100 text-gray-600">{saleLabel(b.sale!)}</span>
                                        <Link
                                            href={`/admin/settings/${encodeURIComponent(b.code)}`}
                                            className="shrink-0 text-xs underline text-slate-600 py-2"
                                        >
                                            卡盒設定
                                        </Link>
                                    </div>
                                ) : (
                                    <button
                                        onClick={() => onPick(b)}
                                        className="w-full text-left bg-white rounded-xl p-3 flex items-center gap-3 shadow-sm hover:ring-2 hover:ring-emerald-500"
                                    >
                                        {info}
                                        <span className="shrink-0 text-xs font-bold text-emerald-700">選這盒 →</span>
                                    </button>
                                )}
                            </li>
                        )
                    })}
                </ul>
                {boxes?.some((b) => b.sale) && (
                    <p className="text-[11px] text-gray-500">已經在賣的卡盒目前不能再開一次販售（一盒一次），請到卡盒設定管理；同一盒開兩團排在之後的版本。</p>
                )}
            </section>

            <button
                onClick={() => setAdding(true)}
                className="w-full py-3 rounded-xl border-2 border-dashed border-slate-300 text-sm font-bold text-slate-700 bg-white/60"
            >
                ＋ 型錄沒有？加入新的卡盒（wiki 帶入或手動填）
            </button>
        </div>
    )
}
