'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { useParams, useRouter } from 'next/navigation'
import AdminHeader, { adminHome } from '@/app/admin/_components/admin-header'
import type { BoxSummary } from '@/app/admin/_components/box-list'
import { canStartPreorder } from '@/lib/box/box-sales'
import { isItemMode } from '@/lib/box/category'
import { notify } from '@/app/_components/dialog'
import { useLeaveGuard } from '@/app/admin/_components/use-leave-guard'
import StepPick from './step-pick'
import { allSkuIds, pickSummary, timeError, type WizardCard } from './sell-rules'

// 賣這盒（後台首頁的「＋ 賣這盒」）：建立單卡預購（POST /api/admin/boxes/[code]/sales）
// - 預購時間 → 勾要賣的卡與稀有度（預設全選，沒勾的群友看不到）→ 確認，建立並公開或先建立
//   一盒只開一次；開過的導回後台首頁
// - 手上現貨、上露天不用另外開：在露天・庫存頁補手上現貨、導出
// - 卡盒還沒有卡表：先到型錄與卡表匯入
// 離開再回來時 Next 會保留頁面狀態（Activity）：建立成功後把表單清掉（reset），回來不會看到上一次填的
type Step = 'times' | 'pick' | 'confirm'

export default function SellWizard() {
    const router = useRouter()
    const { code } = useParams<{ code: string }>()
    const enc = encodeURIComponent(code)
    const [box, setBox] = useState<BoxSummary | null>(null)
    const [cards, setCards] = useState<WizardCard[] | null>(null)
    const [error, setError] = useState('')
    const [step, setStep] = useState<Step>('times')
    const [openAt, setOpenAt] = useState('')
    const [closeAt, setCloseAt] = useState('')
    const [selected, setSelected] = useState<Set<number>>(new Set())
    const [busy, setBusy] = useState(false)

    const hasUnsaved = openAt !== '' || closeAt !== '' || (cards !== null && selected.size !== allSkuIds(cards).length)
    const itemMode = isItemMode(box)
    useLeaveGuard(
        hasUnsaved && !busy,
        () => ({
            title: '尚未完成設定',
            message: '已經填了預購設定但還沒建立，現在離開會遺失修改。確定離開？',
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
        setStep('times')
        setOpenAt('')
        setCloseAt('')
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

    const header = <AdminHeader title="📣 單卡預購" subtitle={box ? `${box.code} ${box.name}` : code} backHref={adminHome(code)} backLabel="總覽" />

    if (error || (box && !canStartPreorder(box)) || (cards && cards.length === 0)) {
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
                                  ? '周邊不開放單卡預購；手上的現貨在「露天・庫存」補上、導出露天。'
                                  : '這盒已經開過單卡預購了（一盒只開一次）；剩下的卡和手上現貨在「露天・庫存」上露天。')}
                    </p>
                    <Link
                        href={cards?.length === 0 ? `/admin/settings/${enc}#${itemMode ? 'cards' : 'import'}` : `/admin/ruten/${enc}`}
                        className="inline-block bg-slate-800 text-white px-4 py-2 rounded-lg font-bold"
                    >
                        {cards?.length === 0 ? (itemMode ? '到商品清單新增商品' : '到型錄與卡表匯入卡表') : '到露天・庫存'}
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
    const timeProblem = timeError(openAt, closeAt, new Date())
    // 進度條：精簡字數，確保 375px 手機上 4 格完整顯示不截字
    const labels = ['型錄', '時間', '選卡', '確認']
    const at = { times: 1, pick: 2, confirm: 3 }[step]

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
                    </p>
                </div>

                {step === 'times' && (
                    <div className="space-y-3">
                        <p className="text-xs text-gray-600">
                            群友訂單卡拿號碼牌，開盒後依號碼牌配卡；庫存可群內加購、再轉露天。一盒只開一次，通常在卡盒發售前開。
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
                                <li>群友價在截單後定價、定版；庫存再轉露天</li>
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

            {/* 選卡：下方固定一列顯示目前選了多少，按下一步 */}
            {step === 'pick' && (
                <div className="fixed bottom-0 inset-x-0 bg-white border-t z-10">
                    <div className="max-w-2xl mx-auto px-4 py-3 flex items-center gap-3">
                        <p className="flex-1 text-sm leading-snug">
                            <strong>已選 {pick.cardCount} 張卡</strong>
                            <br />
                            <span className="text-xs text-gray-500">
                                {pick.skuCount} 個品項{pick.skippedSkuCount > 0 && `（不賣 ${pick.skippedSkuCount} 個）`}
                            </span>
                        </p>
                        <button
                            onClick={() => goto('confirm')}
                            disabled={pick.skuCount === 0}
                            className="shrink-0 bg-slate-800 text-white px-5 py-3 rounded-xl font-bold text-sm disabled:opacity-40"
                        >
                            下一步
                        </button>
                    </div>
                </div>
            )}
        </main>
    )
}
