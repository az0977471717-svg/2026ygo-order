'use client'

import { useEffect, useState } from 'react'
import type { BoxCatalog, BoxPreorderHead } from '@/lib/box/catalog'
import BoxOrder from './box-order'
import BoxPreorderView from './box-preorder-view'

// 卡盒頁：同一盒同時開單卡（單卡預購或群內現貨）和整盒預購時，頁首下方用分頁切換
// 網址帶 #box（大廳的整盒預購卡片）直接打開整盒預購分頁；只有其中一種就不顯示分頁

export default function BoxTabs({ catalog, boxHead }: { catalog: BoxCatalog | null; boxHead: BoxPreorderHead | null }) {
    const [tab, setTab] = useState<'cards' | 'box'>(catalog ? 'cards' : 'box')
    useEffect(() => {
        if (catalog && boxHead && window.location.hash === '#box') Promise.resolve().then(() => setTab('box'))
    }, [catalog, boxHead])

    const pick = (t: 'cards' | 'box') => {
        setTab(t)
        window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search + (t === 'box' ? '#box' : ''))
    }
    const tabs =
        catalog && boxHead ? (
            <div className="max-w-md mx-auto px-4 pb-2 flex gap-2" role="tablist">
                {(
                    [
                        ['cards', catalog.status === 'SHOP' ? '群內現貨' : '單卡預購'],
                        ['box', '整盒預購'],
                    ] as const
                ).map(([key, label]) => (
                    <button
                        key={key}
                        role="tab"
                        aria-selected={tab === key}
                        onClick={() => pick(key)}
                        className={`flex-1 py-1.5 rounded-lg text-sm font-bold ${tab === key ? 'bg-emerald-700 text-white' : 'bg-gray-100 text-gray-700'}`}
                    >
                        {label}
                    </button>
                ))}
            </div>
        ) : null

    if (tab === 'box' && boxHead) return <BoxPreorderView code={boxHead.code} name={boxHead.name} tabs={tabs} />
    return catalog ? <BoxOrder catalog={catalog} tabs={tabs} /> : null
}
