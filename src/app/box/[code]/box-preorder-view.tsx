'use client'

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import Link from 'next/link'
import { CodeTag } from '@/app/_components/code-tag'
import { ask, notify } from '@/app/_components/dialog'
import { ChevronLeftIcon, UserIcon } from '@/app/_components/icons'
import { useRefreshOnReturn } from '@/app/_components/use-refresh-on-return'
import MemberNotice from '@/app/member-notice'
import { loadMeResult, type Me } from '@/lib/core/me'
import { MAX_BOX_QTY, tierLadder } from '@/lib/box-preorder/box-preorder-rules'
import type { PlayerBoxMine, PlayerBoxSale } from '@/lib/box-preorder/player-view'

// 卡盒頁的整盒預購：湊盒階梯、全團已喊幾盒、我要幾盒（喊單中可以自由加減、取消）
// 叫貨後只能看（要退找店長代為退盒）；公布到貨後到「我的訂單」結帳
// 有專屬價的人只看到「你的每盒價」，不寫原因；別人看不到這行

type Data = { sale: PlayerBoxSale; mine: PlayerBoxMine | null; myPrice: { unitPrice: number; special: boolean } | null; loggedIn: boolean; approved: boolean }

const money = (n: number) => `$${n.toLocaleString('zh-TW')}`
const fmt = (iso: string | null) => (iso ? new Date(iso).toLocaleString('zh-TW', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }) : '')

export default function BoxPreorderView({ code, name, tabs }: { code: string; name: string; tabs?: ReactNode }) {
    const [data, setData] = useState<Data | null | 'error'>(null)
    const [me, setMe] = useState<Me | null>(null)
    const [qty, setQty] = useState<number | null>(null)
    const [busy, setBusy] = useState(false)
    const busyRef = useRef(false)
    const api = `/api/box/${encodeURIComponent(code)}/box-preorder`

    const load = useCallback(async () => {
        try {
            const d = await (await fetch(api)).json()
            setData(d.success ? (d as Data) : 'error')
        } catch (e) {
            console.error(e)
            setData('error')
        }
    }, [api])
    useEffect(() => {
        let ignore = false
        Promise.all([fetch(api).then((r) => r.json()), loadMeResult()])
            .then(([d, m]) => {
                if (ignore) return
                setData(d.success ? (d as Data) : 'error')
                if (m.ok) setMe(m.user)
            })
            .catch(() => !ignore && setData('error'))
        return () => {
            ignore = true
        }
    }, [api])
    useRefreshOnReturn(() => void load())

    const header = (
        <header className="bg-white border-b border-gray-200 sticky top-0 z-10">
            <div className="max-w-md mx-auto px-4 pt-3 pb-2">
                <div className="flex items-center justify-between gap-2 text-xs font-bold">
                    <Link href="/" className="flex items-center gap-1 text-gray-600 hover:text-gray-800 py-1.5 pr-2">
                        <ChevronLeftIcon size={16} />
                        大廳
                    </Link>
                    {me && (
                        <Link href="/orders" className="flex items-center gap-1 text-emerald-700 py-1.5 pl-2">
                            <UserIcon size={16} />
                            我的訂單
                        </Link>
                    )}
                </div>
                <h1 className="text-lg font-black leading-snug">{name}</h1>
                <p className="flex items-center gap-2 text-xs text-gray-600 mt-0.5">
                    <CodeTag code={code} />
                    {data && data !== 'error' && data.sale.phase === 'OPEN' && <span>{fmt(data.sale.closeAt)} 叫貨</span>}
                </p>
            </div>
            {tabs}
        </header>
    )
    const shell = (body: ReactNode) => (
        <main className="min-h-screen bg-gray-100 pb-28 text-gray-800">
            {header}
            <div className="max-w-md mx-auto p-4 space-y-4">{body}</div>
        </main>
    )

    if (data === null) return shell(<p className="text-center text-gray-500 text-sm p-6">載入整盒預購中...</p>)
    if (data === 'error') return shell(<p className="text-center text-gray-500 text-sm p-6">目前沒有開放的整盒預購，或網路不穩，請稍後再試。</p>)

    const { sale, mine, myPrice } = data
    const current = mine?.qty ?? 0
    const want = qty ?? current
    const unit = myPrice?.unitPrice ?? sale.groupPrice
    const max = sale.maxPerUser ?? MAX_BOX_QTY
    const ladder = tierLadder(sale.basePrice, sale.tiers)
    const activeTier = [...ladder].reverse().find((t) => sale.total >= t.minBoxes) ?? ladder[0]

    if (sale.phase === 'SCHEDULED') {
        return shell(<p className="bg-white rounded-2xl p-6 text-center text-sm text-gray-600">{fmt(sale.openAt)} 開放喊單，到時候再來看看。</p>)
    }

    const submitQty = async (target: number) => {
        if (busyRef.current || target === current) return
        if (target === 0 && !(await ask(`取消這盒的整盒預購（${current} 盒）？`, { title: '取消喊盒', confirmText: '取消喊盒', danger: true }))) return
        busyRef.current = true
        setBusy(true)
        try {
            const d = await (await fetch(api, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ qty: target }) })).json()
            void notify(d.success ? `${d.message}。${fmt(sale.closeAt)} 叫貨前都能隨時改或取消；叫貨後由店長代退。` : d.error, { title: d.success ? '整盒預購' : '送出失敗' })
            if (d.success) {
                setData({ ...data, sale: d.sale, mine: d.mine, myPrice: d.myPrice })
                setQty(null)
            } else await load()
        } catch (e) {
            console.error(e)
            void notify('沒收到伺服器回應，請重新整理確認結果', { title: '送出失敗' })
        } finally {
            busyRef.current = false
            setBusy(false)
        }
    }

    return shell(
        <>
            <section className="bg-white rounded-2xl p-4 shadow-sm border border-gray-200 space-y-3">
                <h2 className="font-bold">湊盒優惠</h2>
                <ul className="space-y-1 text-sm">
                    {ladder.map((t) => {
                        const on = t === activeTier && sale.finalPrice === null
                        const isNext = sale.next?.minBoxes === t.minBoxes
                        return (
                            <li key={t.minBoxes} className={`flex items-center gap-2 ${on ? 'font-bold' : 'text-gray-600'}`}>
                                <span className="w-4">{on ? '▶' : ''}</span>
                                <span className="w-20">{t.minBoxes} 盒起</span>
                                <span>{money(t.unitPrice)}</span>
                                {on && <span className="text-xs text-emerald-700">← 目前</span>}
                                {isNext && <span className="text-xs text-amber-700">（再 {sale.next!.need} 盒）</span>}
                            </li>
                        )
                    })}
                </ul>
                <p className="text-sm">
                    全團已喊 <strong>{sale.total}</strong> 盒
                    {sale.finalPrice !== null && `・最終每盒 ${money(sale.finalPrice)}`}
                </p>
            </section>

            {!data.approved ? (
                <MemberNotice me={me} />
            ) : sale.phase === 'OPEN' ? (
                <section className="bg-white rounded-2xl p-4 shadow-sm border border-gray-200 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                        <span className="font-bold">我要</span>
                        <div className="flex items-center gap-2">
                            <button
                                disabled={want <= (current > 0 ? 1 : 0) || busy}
                                onClick={() => setQty(Math.max(current > 0 ? 1 : 0, want - 1))}
                                aria-label="少一盒"
                                className="w-10 h-10 rounded-lg border border-gray-300 text-lg font-bold disabled:opacity-40"
                            >
                                −
                            </button>
                            <span className="w-8 text-center text-lg font-bold">{want}</span>
                            <button
                                disabled={want >= max || busy}
                                onClick={() => setQty(Math.min(max, want + 1))}
                                aria-label="多一盒"
                                className="w-10 h-10 rounded-lg border border-gray-300 text-lg font-bold disabled:opacity-40"
                            >
                                ＋
                            </button>
                            <span className="text-sm">盒</span>
                        </div>
                    </div>
                    <p className="text-sm text-gray-700">
                        {myPrice?.special ? `你的每盒價 ${money(unit)}` : `每盒 ${money(unit)}`}
                        {sale.maxPerUser !== null && <span className="text-xs text-gray-500">（每人最多 {sale.maxPerUser} 盒）</span>}
                    </p>
                    {mine && mine.qty > 0 && <p className="text-xs text-gray-600">目前喊 {mine.qty} 盒・號碼牌 {mine.ticketNos.map((n) => `#${n}`).join('、')}</p>}
                    <div className="washi-safe border rounded-xl px-3 py-2 text-xs leading-relaxed">
                        <p className="font-bold">✓ {fmt(sale.closeAt)} 叫貨前都能隨時改盒數或取消</p>
                        <p className="text-gray-600 mt-0.5">叫貨後由店長代退・最終價依實到盒數公布時確定</p>
                    </div>
                    <button
                        disabled={busy || want === current || want === 0}
                        onClick={() => void submitQty(want)}
                        className="w-full py-3 rounded-xl font-bold text-sm bg-emerald-700 hover:bg-emerald-800 text-white disabled:opacity-40"
                    >
                        {want === 0
                            ? '先點上方 ＋ 選擇盒數'
                            : want === current
                              ? `目前已喊 ${current} 盒`
                              : current > 0
                                ? `更新為 ${want} 盒（共約 ${money(want * unit)}）`
                                : `確認喊 ${want} 盒（共約 ${money(want * unit)}）`}
                    </button>
                    {current > 0 && (
                        <div className="text-center text-xs text-gray-600">
                            不再需要了？
                            <button
                                type="button"
                                disabled={busy}
                                onClick={() => void submitQty(0)}
                                className="underline text-red-600 min-h-8 px-1.5 ml-0.5 disabled:opacity-40"
                            >
                                取消喊盒
                            </button>
                        </div>
                    )}
                </section>
            ) : sale.phase === 'ORDERED' ? (
                <section className="bg-white rounded-2xl p-4 shadow-sm border border-gray-200 text-sm space-y-1">
                    <p className="font-bold">已叫貨，等到貨中</p>
                    {mine && mine.qty > 0 ? (
                        <p className="text-gray-700">
                            你喊 {mine.qty} 盒，號碼牌 {mine.ticketNos.map((n) => `#${n}`).join('、')}。要退請找店長。
                        </p>
                    ) : (
                        <p className="text-gray-600">這次你沒有喊盒。</p>
                    )}
                </section>
            ) : (
                <section className="bg-white rounded-2xl p-4 shadow-sm border border-gray-200 text-sm space-y-2">
                    <p className="font-bold">已到貨</p>
                    {mine && mine.qty + mine.allocated > 0 ? (
                        <>
                            <p className="text-gray-700">
                                配到 {mine.allocated} / {mine.qty} 盒{mine.qty > mine.allocated && `，另 ${mine.qty - mine.allocated} 盒這次沒到貨（不計費）`}
                            </p>
                            <Link href="/orders" className="block text-center py-2.5 rounded-xl font-bold text-sm bg-emerald-700 text-white">
                                到我的訂單{mine.checkedOutAt ? '查看' : '確認金額結帳'}
                            </Link>
                        </>
                    ) : (
                        <p className="text-gray-600">這次你沒有喊盒。</p>
                    )}
                </section>
            )}
        </>
    )
}
