'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { useParams, useRouter } from 'next/navigation'
import AdminHeader, { adminHome } from '@/app/admin/_components/admin-header'
import type { BoxSummary } from '@/app/admin/_components/box-list'
import { activeStock, canStartPreorder } from '@/lib/box/box-sales'
import { isItemMode } from '@/lib/box/category'
import { notify } from '@/app/_components/dialog'
import { useLeaveGuard } from '@/app/admin/_components/use-leave-guard'
import StepPick from './step-pick'
import StepStock from './step-stock'
import { allSkuIds, pickSummary, stockSummary, timeError, type WizardCard } from './sell-rules'

// 賣這盒（後台首頁的「＋ 賣這盒」）：建立一次販售（POST /api/admin/boxes/[code]/sales）
// - 單卡預購（?kind=preorder）：預購時間 → 勾要賣的卡與稀有度（預設全選，沒勾的群友看不到）→ 確認，建立並公開或先建立
//   一盒只開一次；開過的導回後台首頁
// - 上架露天（?kind=stock）：填手上每個品項幾張 → 建立後直接到這次上架的露天導出（?sale=）設定價格；
//   同時只能開一次，已經有開著的導去那次的露天導出（補貨在那裡加張數）
// - 卡盒還沒有卡表：先到型錄與卡表匯入
// 離開再回來時 Next 會保留頁面狀態（Activity）：建立成功後把表單清掉（reset），回來不會看到上一次填的
type Step = 'times' | 'pick' | 'confirm' | 'stock'

export default function SellWizard({ kind }: { kind: 'PREORDER' | 'STOCK' }) {
    const router = useRouter()
    const { code } = useParams<{ code: string }>()
    const enc = encodeURIComponent(code)
    const [box, setBox] = useState<BoxSummary | null>(null)
    const [cards, setCards] = useState<WizardCard[] | null>(null)
    const [error, setError] = useState('')
    const [step, setStep] = useState<Step>(kind === 'STOCK' ? 'stock' : 'times')
    const [openAt, setOpenAt] = useState('')
    const [closeAt, setCloseAt] = useState('')
    const [selected, setSelected] = useState<Set<number>>(new Set())
    const [qty, setQty] = useState<Record<number, number>>({})
    const [busy, setBusy] = useState(false)

    const hasUnsaved =
        kind === 'STOCK'
            ? Object.values(qty).some((v) => v > 0)
            : openAt !== '' || closeAt !== '' || (cards !== null && selected.size !== allSkuIds(cards).length)
    const itemMode = isItemMode(box)
    const qtyWord = itemMode ? '數量' : '張數'
    useLeaveGuard(
        hasUnsaved && !busy,
        () => ({
            title: '尚未完成設定',
            message:
                kind === 'STOCK'
                    ? `已經填了手上${qtyWord}但還沒建立上架，現在離開會遺失填好的${qtyWord}。確定離開？`
                    : '已經填了預購設定但還沒建立，現在離開會遺失修改。確定離開？',
            confirmText: '放棄並離開',
        })
    )

    useEffect(() => {
        let ignore = false
        Promise.all([
            fetch(`/api/admin/boxes/${enc}/sales`).then((r) => r.json()),
            fetch(`/api/admin/boxes/${enc}/cards`).then((r) => r.json()),
        ])
            .then(([b, c]) => {
                if (ignore) return
                if (!b.success || !c.success) {
                    setError(b.error ?? c.error ?? '載入失敗')
                    return
                }
                const list: WizardCard[] = c.cards.map((x: WizardCard) => ({ ...x, skus: x.skus.map(({ id, rarity }) => ({ id, rarity })) }))
                setBox(b.box)
                setCards(list)
                setSelected(new Set(allSkuIds(list)))
            })
            .catch(() => !ignore && setError('載入失敗，請確認網路狀態'))
        return () => {
            ignore = true
        }
    }, [enc])

    const reset = () => {
        setStep(kind === 'STOCK' ? 'stock' : 'times')
        setOpenAt('')
        setCloseAt('')
        setQty({})
        if (cards) setSelected(new Set(allSkuIds(cards)))
    }

    const goto = (s: Step) => {
        setStep(s)
        window.scrollTo(0, 0)
    }

    const createSale = async (body: Record<string, unknown>): Promise<{ saleId: number } | null> => {
        setBusy(true)
        try {
            const data = await fetch(`/api/admin/boxes/${enc}/sales`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(body),
            }).then((r) => r.json())
            if (!data.success) {
                await notify(data.error, { title: '建立失敗' })
                return null
            }
            return data
        } catch (e) {
            console.error(e)
            await notify('請確認網路或伺服器狀態', { title: '建立失敗' })
            return null
        } finally {
            setBusy(false)
        }
    }

    const createPreorder = async (publish: boolean) => {
        if (!cards) return
        const ok = await createSale({
            kind: 'PREORDER',
            openAt: new Date(openAt).toISOString(),
            closeAt: new Date(closeAt).toISOString(),
            skuIds: allSkuIds(cards).filter((id) => selected.has(id)),
            publish,
        })
        if (!ok) return
        await notify(publish ? '已建立並公開，到開放時間群友就能在大廳看到。' : '已建立（準備中），之後到預購設定公開給群友。')
        reset()
        router.push(adminHome(code))
    }

    const createStock = async () => {
        if (!cards) return
        const ok = await createSale({ kind: 'STOCK', items: allSkuIds(cards).map((skuId) => ({ skuId, qty: qty[skuId] ?? 0 })) })
        if (!ok) return
        reset()
        router.push(`/admin/ruten/${enc}?sale=${ok.saleId}`)
    }

    const title = kind === 'STOCK' ? '🛒 上架露天' : '📣 單卡預購'
    const header = <AdminHeader title={title} subtitle={box ? `${box.code} ${box.name}` : code} backHref={adminHome(code)} backLabel="總覽" />

    // 已經有開著的露天上架：導去那次（補貨在那裡加數量 / 張數）
    const openStock = box && kind === 'STOCK' ? activeStock(box) : null
    if (openStock) {
        return (
            <main className="min-h-screen bg-gray-100 text-gray-800">
                {header}
                <div className="max-w-2xl mx-auto p-6 text-center space-y-3 text-sm text-gray-600">
                    <p>
                        {itemMode
                            ? '這個周邊已經有一次露天上架開著（同時只能一次）。補貨請在那次的露天導出頁「調整數量」加上；要重開請先在後台首頁結束那次。'
                            : '這盒已經有一次露天上架開著（同時只能一次）。補貨請在那次的露天導出頁「調整張數」加上；要重開請先在後台首頁結束那次。'}
                    </p>
                    <Link href={`/admin/ruten/${enc}?sale=${openStock.id}`} className="inline-block bg-slate-800 text-white px-4 py-2 rounded-lg font-bold">
                        到這次的露天導出
                    </Link>
                </div>
            </main>
        )
    }

    if (error || (box && kind === 'PREORDER' && !canStartPreorder(box)) || (cards && cards.length === 0)) {
        return (
            <main className="min-h-screen bg-gray-100 text-gray-800">
                {header}
                <div className="max-w-2xl mx-auto p-6 text-center space-y-3 text-sm text-gray-600">
                    <p>
                        {error ||
                            (cards?.length === 0
                                ? itemMode
                                    ? '還沒有商品，先到「商品清單」新增商品。'
                                    : '這盒還沒有卡表，先到「型錄與卡表」匯入卡表。'
                                : itemMode
                                  ? '周邊目前僅支援上架露天，不開放單卡預購。'
                                  : '這盒已經開過單卡預購了（一盒只開一次）；剩下的卡可以「上架露天」。')}
                    </p>
                    <Link
                        href={
                            cards?.length === 0
                                ? `/admin/settings/${enc}#${itemMode ? 'cards' : 'import'}`
                                : itemMode && !activeStock(box!)
                                  ? `/admin/sell/${enc}?kind=stock`
                                  : adminHome(code)
                        }
                        className="inline-block bg-slate-800 text-white px-4 py-2 rounded-lg font-bold"
                    >
                        {cards?.length === 0
                            ? itemMode
                                ? '到商品清單新增商品'
                                : '到型錄與卡表匯入卡表'
                            : itemMode && !activeStock(box!)
                              ? '前往上架露天'
                              : itemMode
                                ? '回到這個周邊'
                                : '回到這盒'}
                    </Link>
                </div>
            </main>
        )
    }
    if (!box || !cards) {
        return (
            <main className="min-h-screen bg-gray-100 text-gray-800">
                {header}
                <p className="p-8 text-center text-gray-500">載入中...</p>
            </main>
        )
    }

    const pick = pickSummary(cards, selected)
    const stock = stockSummary(qty)
    const timeProblem = timeError(openAt, closeAt, new Date())
    // 進度條：精簡字數，確保 375px 手機上 4 格完整顯示不截字
    const labels = kind === 'STOCK' ? (itemMode ? ['商品清單', '填數量'] : ['型錄', '填張數']) : ['型錄', '時間', '選卡', '確認']
    const at = { times: 1, pick: 2, confirm: 3, stock: 1 }[step]
    // 換用途：另一種現在能開才給連結
    const other = kind === 'STOCK' ? (canStartPreorder(box) ? 'preorder' : null) : activeStock(box) ? null : 'stock'

    return (
        <main className="min-h-screen bg-gray-100 pb-28 text-gray-800">
            {header}
            <div className="max-w-2xl mx-auto p-4 space-y-4">
                <div className="space-y-1.5">
                    <ol className="flex gap-1 text-[11px]" aria-label="步驟">
                        {labels.map((l, i) => (
                            <li
                                key={l}
                                aria-current={i === at ? 'step' : undefined}
                                className={`flex-1 min-w-0 truncate text-center px-1 py-1.5 rounded-full ${
                                    i === at ? 'bg-slate-800 text-white font-bold' : i < at ? 'bg-emerald-100 text-emerald-800' : 'bg-white text-gray-500'
                                }`}
                            >
                                {i < at ? '✓' : i + 1} {l}
                            </li>
                        ))}
                    </ol>
                    <p className="flex gap-3 text-[11px]">
                        <Link href="/admin" className="text-emerald-700 underline">
                            {itemMode ? '切換周邊 / 卡盒' : '換一盒'}
                        </Link>
                        {other && (
                            <Link href={`/admin/sell/${enc}?kind=${other}`} className="text-emerald-700 underline">
                                {other === 'stock' ? '改用上架露天' : '改用單卡預購'}
                            </Link>
                        )}
                    </p>
                </div>

                {step === 'times' && (
                    <div className="space-y-3">
                        <p className="text-xs text-gray-600">
                            群友訂單卡拿號碼牌，開盒後依號碼牌配卡；剩卡可群內加購、再轉露天。一盒只開一次，通常在卡盒發售前開。
                        </p>
                        <div className="bg-white rounded-xl p-4 shadow-sm grid sm:grid-cols-2 gap-3 text-xs text-gray-600">
                            <label className="space-y-1">
                                <span className="font-bold text-gray-800">開放預購</span>
                                <input
                                    type="datetime-local"
                                    value={openAt}
                                    onChange={(e) => setOpenAt(e.target.value)}
                                    className="w-full text-sm border rounded-lg px-2 py-2 bg-gray-50"
                                />
                            </label>
                            <label className="space-y-1">
                                <span className="font-bold text-gray-800">截單</span>
                                <input
                                    type="datetime-local"
                                    value={closeAt}
                                    onChange={(e) => setCloseAt(e.target.value)}
                                    className="w-full text-sm border rounded-lg px-2 py-2 bg-gray-50"
                                />
                            </label>
                            {(openAt || closeAt) && timeProblem && <p className="sm:col-span-2 text-amber-700">{timeProblem}</p>}
                        </div>
                        <button
                            onClick={() => goto('pick')}
                            disabled={!!timeProblem}
                            className="w-full bg-slate-800 text-white py-3 rounded-xl font-bold text-sm disabled:opacity-40"
                        >
                            下一步：選要賣的卡
                        </button>
                    </div>
                )}

                {step === 'pick' && <StepPick cards={cards} selected={selected} onChange={setSelected} />}
                {step === 'stock' && (
                    <>
                        <p className="text-xs text-gray-600">
                            {itemMode
                                ? '填手上每個品項有幾件（沒填的算 0），建立後到露天導出設定價格。之後露天賣掉的可以在露天導出頁扣掉。'
                                : '填手上每個品項有幾張（沒填的算 0），建立後到露天導出設定價格。群友看不到；之後露天賣掉的可以在露天導出頁扣掉。'}
                        </p>
                        <StepStock cards={cards} qty={qty} onChange={setQty} itemMode={itemMode} />
                    </>
                )}

                {step === 'confirm' && (
                    <div className="space-y-3">
                        <p className="text-sm font-bold">確認單卡預購</p>
                        <dl className="bg-white rounded-xl shadow-sm px-4 divide-y text-sm">
                            {[
                                ['卡盒', `${box.code} ${box.name}`],
                                ['預購期間', `${new Date(openAt).toLocaleString()} 開放\n${new Date(closeAt).toLocaleString()} 截單`],
                                [
                                    '要賣的卡',
                                    `${pick.cardCount} 張卡・${pick.skuCount} 個品項${pick.skippedSkuCount > 0 ? `\n不賣 ${pick.skippedSkuCount} 個品項（群友看不到）` : ''}`,
                                ],
                            ].map(([k, v]) => (
                                <div key={k} className="flex justify-between gap-3 py-3">
                                    <dt className="text-gray-500 shrink-0">{k}</dt>
                                    <dd className="text-right font-bold whitespace-pre-line">{v}</dd>
                                </div>
                            ))}
                        </dl>
                        <div className="bg-emerald-50 rounded-xl p-4 text-xs text-emerald-900 space-y-1">
                            <p className="font-bold">建立之後</p>
                            <ol className="list-decimal pl-4 space-y-0.5">
                                <li>公開後，到開放時間卡盒出現在群友大廳</li>
                                <li>截單後到「開盒配卡」填開出張數、公布配卡</li>
                                <li>群友價在截單後定價、定版；剩卡再轉露天</li>
                            </ol>
                        </div>
                        <button
                            onClick={() => createPreorder(true)}
                            disabled={busy}
                            className="w-full bg-emerald-600 text-white py-3 rounded-xl font-bold text-sm disabled:opacity-40"
                        >
                            {busy ? '建立中...' : '建立並公開給群友'}
                        </button>
                        <button
                            onClick={() => createPreorder(false)}
                            disabled={busy}
                            className="w-full bg-white border py-3 rounded-xl font-bold text-sm disabled:opacity-40"
                        >
                            先建立，之後再公開
                        </button>
                    </div>
                )}

                {(step === 'pick' || step === 'confirm') && (
                    <button onClick={() => goto(step === 'confirm' ? 'pick' : 'times')} className="text-xs text-gray-500 underline">
                        ← 上一步
                    </button>
                )}
            </div>

            {/* 選卡 / 填張數：下方固定一列顯示目前選了多少，按下一步 */}
            {(step === 'pick' || step === 'stock') && (
                <div className="fixed bottom-0 inset-x-0 bg-white border-t z-10">
                    <div className="max-w-2xl mx-auto px-4 py-3 flex items-center gap-3">
                        <p className="flex-1 text-sm leading-snug">
                            {step === 'pick' ? (
                                <>
                                    <strong>已選 {pick.cardCount} 張卡</strong>
                                    <br />
                                    <span className="text-xs text-gray-500">
                                        {pick.skuCount} 個品項{pick.skippedSkuCount > 0 && `（不賣 ${pick.skippedSkuCount} 個）`}
                                    </span>
                                </>
                            ) : (
                                <>
                                    <strong>
                                        上架 {stock.skuCount} 項・共 {stock.totalQty} {itemMode ? '件' : '張'}
                                    </strong>
                                    <br />
                                    <span className="text-xs text-gray-500">建立後直接到露天導出設定價格</span>
                                </>
                            )}
                        </p>
                        {step === 'pick' ? (
                            <button
                                onClick={() => goto('confirm')}
                                disabled={pick.skuCount === 0}
                                className="shrink-0 bg-slate-800 text-white px-5 py-3 rounded-xl font-bold text-sm disabled:opacity-40"
                            >
                                下一步
                            </button>
                        ) : (
                            <button
                                onClick={createStock}
                                disabled={busy || stock.skuCount === 0}
                                className="shrink-0 bg-slate-800 text-white px-4 py-3 rounded-xl font-bold text-sm disabled:opacity-40"
                            >
                                {busy ? '建立中...' : '建立，去設價格'}
                            </button>
                        )}
                    </div>
                </div>
            )}
        </main>
    )
}
