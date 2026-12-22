'use client'

import Link from 'next/link'
import { adminHome } from '@/app/admin/_components/admin-header'
import { isItemMode } from '@/lib/box/category'
import type { BoxSummary } from '@/app/admin/_components/box-list'
import { activeStock, isEnded, leftoverRutenMissing, preorderOf, type SaleSummary } from '@/lib/box/box-sales'

// 露天頁最上面的「這盒的露天，有兩種」切換：🧾 剩卡轉露天（單卡預購配完剩的，橘）／📦 露天上架（手上現貨，藍）
// 不管從頁首「露天」分頁或後台首頁哪個按鈕進來，都看得到這盒有哪幾種露天、現在在哪一種，點一下就切過去
// - 沒開單卡預購：不顯示剩卡轉露天那格（避免以為不見了）
// - 有單卡預購、沒有進行中的露天上架：管理員多一格虛線「＋ 露天上架」（去賣這盒）
// - 剩卡轉露天還沒到（還沒配卡 / 定版）：那格帶 🔒、寫還差幾步
// - 已結束的露天上架不放進切換列，收成一行「已結束的 N 次 → 看紀錄」；正在看的是已結束的那次時才多一格
type Item = { key: string; title: string; sub: string; href: string; tone: 'pre' | 'stock' | 'add'; on: boolean }

const short = (iso: string) => new Date(iso).toLocaleDateString('zh-TW', { month: 'numeric', day: 'numeric' })

export default function RutenSwitcher({ box, current, admin }: { box: BoxSummary; current: SaleSummary | null; admin: boolean }) {
    const enc = encodeURIComponent(box.code)
    const preorder = preorderOf(box)
    const stock = activeStock(box)
    const items: Item[] = []
    // 周邊只有現貨，不寫「手上現貨」；卡盒要寫，跟「剩卡轉露天」分開。日期是這一輪開始上架的日子（不是開盒）
    const item = isItemMode(box)
    const stockPrefix = item ? '' : '手上現貨・'
    if (preorder) {
        const missing = leftoverRutenMissing(preorder)
        items.push({
            key: 'pre',
            title: `🧾 庫存轉露天${missing.length > 0 ? ' 🔒' : ''}`,
            sub: missing.length > 0 ? `第 5 步，還差 ${missing.length} 步` : '單卡預購配完剩的',
            href: `/admin/ruten/${enc}`,
            tone: 'pre',
            on: current?.id === preorder.id,
        })
    }
    if (stock) {
        items.push({ key: 'stock', title: '📦 露天上架', sub: `${stockPrefix}${short(stock.createdAt)} 起上架`, href: `/admin/ruten/${enc}?sale=${stock.id}`, tone: 'stock', on: current?.id === stock.id })
    } else if (preorder && admin) {
        items.push({ key: 'add', title: '＋ 露天上架', sub: item ? '還沒上架' : '手上現貨，還沒上架', href: `/admin/sell/${enc}?kind=stock`, tone: 'add', on: false })
    }
    if (current && current.kind === 'STOCK' && isEnded(current)) {
        items.push({ key: 'ended', title: '📦 露天上架（已結束）', sub: `${short(current.createdAt)} 起上架`, href: `/admin/ruten/${enc}?sale=${current.id}`, tone: 'stock', on: true })
    }
    const ended = box.sales.filter((s) => s.kind === 'STOCK' && isEnded(s)).length

    const ring = { pre: 'border-amber-600 text-amber-700', stock: 'border-sky-600 text-sky-700', add: '' }
    return (
        <div className="space-y-2">
            <p className="text-[11px] font-bold text-slate-500">{item ? '這個周邊型錄的露天：' : items.length > 1 ? '這盒的露天，有兩種：' : '這盒的露天：'}</p>
            <nav aria-label={item ? '這個周邊型錄的露天' : '這盒的露天'} className="flex gap-1 bg-slate-200 rounded-xl p-1">
                {items.map((it) => (
                    <Link
                        key={it.key}
                        href={it.href}
                        aria-current={it.on ? 'page' : undefined}
                        className={`flex-1 min-w-0 rounded-lg px-2 py-1.5 ${
                            it.on
                                ? `bg-white shadow-sm border-2 ${ring[it.tone]}`
                                : it.tone === 'add'
                                  ? 'border border-dashed border-slate-400 text-slate-600'
                                  : 'text-slate-600 hover:bg-white/60'
                        }`}
                    >
                        <span className="block text-xs font-bold truncate">{it.title}</span>
                        <span className="block text-[10px] text-gray-500 truncate">{it.sub}</span>
                    </Link>
                ))}
            </nav>
            {current?.kind === 'PREORDER' && (
                <p className="bg-amber-50 border border-amber-300 text-amber-900 rounded-lg px-3 py-2 text-xs">
                    <strong>你在：庫存轉露天</strong>（單卡預購配完群友剩下的卡，張數自動算）。
                    {items.some((i) => i.tone === 'stock' || i.tone === 'add') && '手上現貨那種露天，點上面「露天上架」。'}
                </p>
            )}
            {current?.kind === 'STOCK' && (
                <p className="bg-sky-50 border border-sky-300 text-sky-900 rounded-lg px-3 py-2 text-xs">
                    <strong>你在：露天上架</strong>（{item ? '' : '手上現貨，'}
                    {short(current.createdAt)} 開始上架；{item ? '數量' : '張數'}自己填，露天賣出後自己扣）。
                    {preorder && '單卡預購的庫存，點上面「庫存轉露天」。'}
                </p>
            )}
            {ended > 0 && (
                <p className="text-[11px] text-gray-500">
                    已結束的露天上架 {ended} 次 →{' '}
                    <Link href={adminHome(box.code)} className="underline">
                        {isItemMode(box) ? '在後台首頁這個周邊的販售紀錄看' : '在後台首頁這盒的販售紀錄看'}
                    </Link>
                </p>
            )}
        </div>
    )
}
