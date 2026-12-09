'use client'

import { useCallback, useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import AdminHeader, { adminHome } from '@/app/admin/_components/admin-header'
import CardImporter from '@/app/admin/settings/[code]/card-importer'
import { ask, notify } from '@/app/_components/dialog'
import StepBox from './step-box'
import StepPick from './step-pick'
import StepStock from './step-stock'
import { allSkuIds, pickSummary, startStep, stockSummary, timeError, type CatalogBox, type WizardCard } from './wizard-rules'

// 選卡盒精靈（取代原本的「新增卡盒」）：選卡盒 → 選用途 → 選卡 / 填張數 → 確認
// - 選卡盒：型錄裡還沒有販售的卡盒，或加入新的卡盒（只建型錄）後匯入卡表
// - 用途：開團賣單卡（填預購時間、勾要賣的卡）或直接上露天（填手上張數，建立後到露天導出設定價格）
// - 最後一步才建立販售（POST /api/admin/boxes/[code]/sales）；中途離開，後台會把這盒列為「繼續建立販售」
// - 網址 ?box=代號：從後台回來繼續做（只有型錄、還沒有販售的卡盒）
type Step = 'box' | 'import' | 'usage' | 'pick' | 'stock' | 'confirm'
type Kind = 'PREORDER' | 'STOCK'

async function getJson(url: string) {
    const res = await fetch(url)
    return res.json()
}

export default function Wizard() {
    const router = useRouter()
    const [step, setStep] = useState<Step>('box')
    const [catalog, setCatalog] = useState<CatalogBox[] | null>(null)
    const [box, setBox] = useState<{ code: string; name: string } | null>(null)
    const [autoWikiUrl, setAutoWikiUrl] = useState<string | null>(null)
    const [cards, setCards] = useState<WizardCard[] | null>(null)
    const [kind, setKind] = useState<Kind>('PREORDER')
    const [openAt, setOpenAt] = useState('')
    const [closeAt, setCloseAt] = useState('')
    const [selected, setSelected] = useState<Set<number>>(new Set())
    const [qty, setQty] = useState<Record<number, number>>({})
    const [busy, setBusy] = useState(false)

    // 讀卡表；第一次讀到時預設全選
    const loadCards = useCallback(async (code: string) => {
        const data = await getJson(`/api/admin/boxes/${encodeURIComponent(code)}/cards`).catch(() => null)
        if (!data?.success) {
            await notify(data?.error ?? '讀取卡表失敗，請稍後再試', { title: '讀取失敗' })
            return []
        }
        const list: WizardCard[] = data.cards.map((c: WizardCard) => ({ ...c, skus: c.skus.map(({ id, rarity }) => ({ id, rarity })) }))
        setCards(list)
        setSelected(new Set(allSkuIds(list)))
        return list
    }, [])

    const begin = useCallback(
        async (b: { code: string; name: string }, from: 'import' | 'usage') => {
            setBox(b)
            setCards(null)
            setQty({})
            if (from === 'usage') await loadCards(b.code)
            setStep(from)
            window.scrollTo(0, 0)
        },
        [loadCards]
    )

    // 載入型錄；網址帶 ?box= 時直接接著做那一盒
    useEffect(() => {
        let ignore = false
        getJson('/api/admin/catalog')
            .then(async (data) => {
                if (ignore) return
                const list: CatalogBox[] = data?.success ? data.boxes : []
                setCatalog(list)
                const code = new URLSearchParams(window.location.search).get('box')
                const found = code ? list.find((b) => b.code === code) : undefined
                if (!found) return
                const start = startStep(found)
                if (start === 'taken') router.replace(`/admin/settings/${encodeURIComponent(found.code)}`)
                else await begin(found, start)
            })
            .catch(() => setCatalog([]))
        return () => {
            ignore = true
        }
    }, [begin, router])

    const goto = (s: Step) => {
        setStep(s)
        window.scrollTo(0, 0)
    }

    // 放棄這一盒：只有型錄、還沒有販售，可以整盒刪掉（卡表一起刪）
    const discard = async () => {
        if (!box) return
        if (!(await ask(`刪除 ${box.code} ${box.name}？\n這盒還沒有販售，會連同卡表一起刪除。`, { danger: true, confirmText: '刪除' }))) return
        const res = await fetch(`/api/admin/boxes/${encodeURIComponent(box.code)}`, {
            method: 'DELETE',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ confirmCode: box.code }),
        })
        const data = await res.json().catch(() => null)
        if (!data?.success) {
            await notify(data?.error ?? '刪除失敗', { title: '刪除失敗' })
            return
        }
        // 回到第一步，型錄拿掉這盒
        setCatalog((list) => list?.filter((b) => b.code !== box.code) ?? null)
        setBox(null)
        setCards(null)
        router.replace('/admin/boxes/new')
        goto('box')
    }

    const createSale = async (body: Record<string, unknown>) => {
        if (!box) return null
        setBusy(true)
        try {
            const res = await fetch(`/api/admin/boxes/${encodeURIComponent(box.code)}/sales`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(body),
            })
            const data = await res.json()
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
        if (!box || !cards) return
        const ok = await createSale({
            kind: 'PREORDER',
            openAt: new Date(openAt).toISOString(),
            closeAt: new Date(closeAt).toISOString(),
            skuIds: allSkuIds(cards).filter((id) => selected.has(id)),
            publish,
        })
        if (!ok) return
        await notify(publish ? '已建立並公開，到開放時間群友就能在大廳看到。' : '已建立（準備中），之後到卡盒設定公開給群友。')
        router.push(adminHome(box.code))
    }

    const createStock = async () => {
        if (!box || !cards) return
        const ok = await createSale({ kind: 'STOCK', items: allSkuIds(cards).map((skuId) => ({ skuId, qty: qty[skuId] ?? 0 })) })
        if (ok) router.push(`/admin/ruten/${encodeURIComponent(box.code)}`)
    }

    const pick = cards ? pickSummary(cards, selected) : null
    const stock = stockSummary(qty)
    const timeProblem = timeError(openAt, closeAt, new Date())
    const labels = ['選卡盒', '用途', kind === 'STOCK' ? '張數' : '選卡', ...(kind === 'STOCK' ? [] : ['確認'])]
    const at = { box: 0, import: 0, usage: 1, pick: 2, stock: 2, confirm: 3 }[step]

    return (
        <main className="min-h-screen bg-gray-100 pb-28 text-gray-800">
            <AdminHeader title="＋ 新增卡盒" subtitle="選卡盒 → 用途 → 選卡 → 確認" backHref="/admin" />
            <div className="max-w-2xl mx-auto p-4 space-y-4">
                <ol className="flex gap-1.5 text-xs" aria-label="步驟">
                    {labels.map((l, i) => (
                        <li
                            key={l}
                            aria-current={i === at ? 'step' : undefined}
                            className={`flex-1 text-center py-1.5 rounded-full ${
                                i === at ? 'bg-slate-800 text-white font-bold' : i < at ? 'bg-emerald-100 text-emerald-800' : 'bg-white text-gray-500'
                            }`}
                        >
                            {i + 1} {l}
                        </li>
                    ))}
                </ol>
                {box && step !== 'box' && (
                    <div className="flex items-center justify-between gap-2 text-sm">
                        <p className="min-w-0 truncate">
                            卡盒：<strong>
                                {box.code} {box.name}
                            </strong>
                        </p>
                        <button onClick={discard} disabled={busy} className="shrink-0 text-xs text-gray-500 underline">
                            不賣這盒了（刪除）
                        </button>
                    </div>
                )}

                {step === 'box' && (
                    <StepBox
                        boxes={catalog}
                        onPick={(b) => {
                            const start = startStep(b)
                            if (start !== 'taken') begin(b, start)
                        }}
                        onCreated={(b, wikiUrl) => {
                            setAutoWikiUrl(wikiUrl)
                            begin(b, 'import')
                        }}
                    />
                )}

                {step === 'import' && box && (
                    <div className="space-y-3">
                        <p className="text-sm font-bold">匯入卡表</p>
                        <CardImporter
                            code={box.code}
                            boxName={box.name}
                            autoWikiUrl={autoWikiUrl}
                            onAutoRead={() => setAutoWikiUrl(null)}
                            onImported={() => loadCards(box.code)}
                        />
                        <button
                            onClick={() => goto('usage')}
                            disabled={!cards || cards.length === 0}
                            className="w-full bg-slate-800 text-white py-3 rounded-xl font-bold text-sm disabled:opacity-40"
                        >
                            {cards && cards.length > 0 ? `下一步：選用途（卡表 ${cards.length} 張）` : '匯入卡表後才能下一步'}
                        </button>
                    </div>
                )}

                {step === 'usage' && (
                    <div className="space-y-3">
                        <p className="text-sm font-bold">這次要怎麼賣？</p>
                        <label
                            className={`flex gap-3 bg-white rounded-xl p-4 shadow-sm cursor-pointer ${kind === 'PREORDER' ? 'ring-2 ring-emerald-600' : ''}`}
                        >
                            <input type="radio" name="kind" checked={kind === 'PREORDER'} onChange={() => setKind('PREORDER')} className="mt-1 accent-emerald-600" />
                            <span className="space-y-1">
                                <span className="block font-bold">開團賣單卡</span>
                                <span className="block text-xs text-gray-600">群友訂單卡拿號碼牌，開盒後依號碼牌配卡；剩卡可群內加購、再轉露天。</span>
                            </span>
                        </label>
                        {kind === 'PREORDER' && (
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
                        )}
                        <label className={`flex gap-3 bg-white rounded-xl p-4 shadow-sm cursor-pointer ${kind === 'STOCK' ? 'ring-2 ring-emerald-600' : ''}`}>
                            <input type="radio" name="kind" checked={kind === 'STOCK'} onChange={() => setKind('STOCK')} className="mt-1 accent-emerald-600" />
                            <span className="space-y-1">
                                <span className="block font-bold">直接上露天</span>
                                <span className="block text-xs text-gray-600">不開團，填手上每張卡有幾張，接著到露天導出設定價格。群友看不到。</span>
                            </span>
                        </label>
                        <p className="text-[11px] text-gray-500">開團賣整盒排在下一個版本。</p>
                        <button
                            onClick={() => goto(kind === 'STOCK' ? 'stock' : 'pick')}
                            disabled={kind === 'PREORDER' && !!timeProblem}
                            className="w-full bg-slate-800 text-white py-3 rounded-xl font-bold text-sm disabled:opacity-40"
                        >
                            {kind === 'STOCK' ? '下一步：填張數' : '下一步：選卡'}
                        </button>
                    </div>
                )}

                {step === 'pick' && cards && <StepPick cards={cards} selected={selected} onChange={setSelected} />}
                {step === 'stock' && cards && <StepStock cards={cards} qty={qty} onChange={setQty} />}

                {step === 'confirm' && box && pick && (
                    <div className="space-y-3">
                        <p className="text-sm font-bold">確認這次販售</p>
                        <dl className="bg-white rounded-xl shadow-sm px-4 divide-y text-sm">
                            {[
                                ['卡盒', `${box.code} ${box.name}`],
                                ['用途', '開團賣單卡'],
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
                                <li>群友價在截單後定價、定版</li>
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

                {step !== 'box' && step !== 'import' && (
                    <button onClick={() => goto(step === 'usage' ? 'box' : step === 'confirm' ? 'pick' : 'usage')} className="text-xs text-gray-500 underline">
                        ← 上一步
                    </button>
                )}
            </div>

            {/* 選卡 / 填張數：下方固定一列顯示目前選了多少，按下一步 */}
            {(step === 'pick' || step === 'stock') && (
                <div className="fixed bottom-0 inset-x-0 bg-white border-t z-10">
                    <div className="max-w-2xl mx-auto px-4 py-3 flex items-center gap-3">
                        <p className="flex-1 text-sm leading-snug">
                            {step === 'pick' && pick ? (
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
                                        上架 {stock.skuCount} 項・共 {stock.totalQty} 張
                                    </strong>
                                    <br />
                                    <span className="text-xs text-gray-500">建立後直接到露天導出設定價格</span>
                                </>
                            )}
                        </p>
                        {step === 'pick' ? (
                            <button
                                onClick={() => goto('confirm')}
                                disabled={!pick || pick.skuCount === 0}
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
