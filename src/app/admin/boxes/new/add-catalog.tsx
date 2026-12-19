'use client'

import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import AdminHeader, { adminHome } from '@/app/admin/_components/admin-header'
import { rememberBox } from '@/app/admin/_components/box-list'
import { useLeaveGuard } from '@/app/admin/_components/use-leave-guard'
import { BoxTask, busyHeaders, isBusyInfo } from '@/app/admin/_components/box-task'
import { busyWho } from '@/lib/box/box-busy-rules'
import { notify } from '@/app/_components/dialog'
import type { WikiPack } from '@/lib/box/wiki-search'
import type { ImportRow } from '@/lib/box/card-import'
import { ITEM_PRESETS, RUTEN_CATEGORY_ACCESSORY, uniqueBoxCode, type BoxMode } from '@/lib/box/category'
import { chunk, codeFromQuery, findDuplicate, guessCode, progressPercent, rowsSummary, type Duplicate } from './catalog-rules'

// 加入型錄精靈（只支援遊戲王 OCG 日版）：打簡稱 → 確認是這盒 → 自動匯入
// 1. 簡稱：打卡號開頭（RV02）或英文 / 日文名稱，到遊戯王カードWiki 找；查到好幾盒先選一盒；查不到改手動填
// 2. 是這盒嗎？讀一次 wiki 頁面（/api/admin/import/wiki-read）：代號、名稱、發售日、卡表張數與前幾張卡
//    - 代號由系統決定（catalog-rules guessCode），不能自己改；名稱可以展開改；wiki 沒寫發售日時要填
//    - 按「是」前檢查代號重複：名稱相同 = 同一盒（打開它／用這次讀到的卡表更新它）；不同 = 別盒，自動編號（RV02-2）
// 3. 自動匯入：建立型錄 → 分批查中文卡名（進度條）→ 匯入卡表；完成後列出要留意的（沒中文名、不認得的稀有度、沒認出的行）
//    - 匯入中離開會少掉什麼寫在畫面上；點頁面上的連結先跳確認，關分頁 / 重新整理用瀏覽器內建的確認
//    - 中途失敗：已建好的型錄留著，可以重試或到「型錄與卡表」自己匯入
// 網址 ?q= 帶入簡稱（卡盒清單「沒找到要賣的卡盒？」帶過來的搜尋字）；?wiki=頁面網址&title=頁名 直接讀那一盒
// 離開再回來時 Next 會保留頁面狀態（Activity）：page.tsx 用網址當 key，完成後也清掉狀態

type Catalog = { code: string; name: string }
type Found = {
    pack: WikiPack
    code: string | null
    name: string
    releaseDate: string // YYYY-MM-DD；wiki 沒寫時空白，要管理員填
    officialUrl: string | null
    rows: ImportRow[]
    skipped: string[]
}
type Run = {
    code: string
    created: boolean
    step: 'create' | 'zh' | 'import' | 'done'
    zhDone: number
    zhTotal: number
    zhFound: number
    zhFailed: boolean
    zhMissing: number // 匯入後還是沒有中文卡名的張數
    imported: number
    error: string | null
}

const ZH_BATCH = 20

async function postJson(url: string, body: unknown, headers: Record<string, string> = {}) {
    const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) })
    return res.json().catch(() => ({ success: false, error: '伺服器回應格式錯誤' }))
}

export default function AddCatalog({ params }: { params: { get: (key: string) => string | null } }) {
    const router = useRouter()
    const [mode, setMode] = useState<BoxMode>(() => (params.get('mode') === 'item' && !params.get('wiki') ? 'ITEM' : 'CATALOG'))
    const [query, setQuery] = useState(params.get('q') ?? params.get('title') ?? '')
    const [busy, setBusy] = useState<string | null>(null) // 進行中的說明（查詢中、讀取中…）
    const [packs, setPacks] = useState<WikiPack[] | null>(null)
    const [notFound, setNotFound] = useState<string | null>(null) // wiki 查不到的字（顯示手動填）
    const [manual, setManual] = useState(false)
    const [found, setFound] = useState<Found | null>(null)
    const [editName, setEditName] = useState(false)
    const [catalog, setCatalog] = useState<Catalog[] | null>(null)
    const [dup, setDup] = useState<Duplicate<Catalog> | null>(null)
    const [run, setRun] = useState<Run | null>(null)
    // 手動填（卡盒型錄）
    const [manualCodeInput, setManualCodeInput] = useState('')
    const [manualName, setManualName] = useState('')
    const [manualDate, setManualDate] = useState('')
    // 周邊型錄（mode ITEM：沒有卡表、沒有發售日、只上露天）
    const [itemName, setItemName] = useState(params.get('q') ?? '')
    const [itemCodeInput, setItemCodeInput] = useState('')
    const [itemPreset, setItemPreset] = useState<string | null>(null)

    const running = !!run && run.step !== 'done' && !run.error
    const step = run ? 2 : found ? 1 : 0

    // 型錄清單：檢查代號重複用
    useEffect(() => {
        fetch('/api/admin/boxes')
            .then((r) => r.json())
            .then((d) => setCatalog(d.success ? d.boxes.map((b: Catalog) => ({ code: b.code, name: b.name })) : []))
            .catch(() => setCatalog([]))
    }, [])

    // 匯入中離開（use-leave-guard）：點頁面上的連結先問（說清楚會少掉什麼）；關分頁 / 重新整理用瀏覽器內建的確認；
    // 離開就停在目前這一步，不在背景接著匯入（回來到「型錄與卡表」再匯入一次）
    const leftRef = useRef(false)
    // 型錄建好後向伺服器登記「這台正在匯入」：其他裝置暫時不能改這盒的型錄和卡片（box-task / lib/box/box-busy）
    const taskRef = useRef<BoxTask | null>(null)
    const LEFT = '離開了這頁，匯入停在這一步；按「重試」從這裡繼續'
    useLeaveGuard(
        running,
        () => ({
            title: '還在匯入，確定要離開？',
            message:
                `離開的話：\n・型錄 ${run?.code ?? ''} ${run?.created ? '已建好，會留著' : '可能還沒建好'}\n` +
                `・卡表還沒匯入，要到「型錄與卡表」再匯入一次\n` +
                `・沒查完的卡沒有中文卡名（已查 ${run?.zhDone ?? 0} / ${run?.zhTotal ?? 0}）\n・看不到完成後「要留意」的清單`,
            confirmText: '仍然離開',
            cancelText: '留下來，繼續匯入',
        }),
        () => {
            leftRef.current = true
            taskRef.current?.end()
        }
    )

    const resetAll = (keepPacks = false) => {
        if (!keepPacks) setPacks(null)
        setNotFound(null)
        setManual(false)
        setManualCodeInput('')
        setFound(null)
        setEditName(false)
        setDup(null)
        setRun(null)
    }

    // 1. 查詢
    const search = async () => {
        const q = query.trim()
        if (!q || busy) return
        resetAll()
        setBusy('到 wiki 查詢中…')
        try {
            const data = await postJson('/api/admin/import/wiki-search', { query: q })
            if (!data.success) {
                await notify(data.error, { title: '查詢失敗' })
                return
            }
            const list: WikiPack[] = data.packs
            if (list.length === 0) setNotFound(q)
            else if (list.length === 1) await load(list[0])
            else setPacks(list)
        } catch (e) {
            console.error(e)
            await notify('查詢失敗，請確認網路狀態', { title: '查詢失敗' })
        } finally {
            setBusy(null)
        }
    }

    // 2. 讀這一盒（卡盒資料＋卡表）
    const load = async (pack: WikiPack) => {
        setBusy(`讀取「${pack.title}」的卡表…`)
        try {
            const data = await postJson('/api/admin/import/wiki-read', { url: pack.url })
            if (!data.success) {
                await notify(data.error, { title: '讀取失敗' })
                return
            }
            const rows: ImportRow[] = data.rows
            setPacks(null)
            setFound({
                pack,
                code: guessCode(data.code, rows, query),
                name: pack.title,
                releaseDate: data.releaseDate ?? '',
                officialUrl: data.officialUrl ?? null,
                rows,
                skipped: data.skipped ?? [],
            })
        } catch (e) {
            console.error(e)
            await notify('讀取失敗，請確認網路狀態', { title: '讀取失敗' })
        } finally {
            setBusy(null)
        }
    }

    // 從網址帶入 wiki 頁面：直接讀那一盒（只做一次）
    const started = useRef(false)
    useEffect(() => {
        const wiki = params.get('wiki')
        if (!wiki || started.current) return
        started.current = true
        load({ url: wiki, title: params.get('title') ?? '' })
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [])

    // 按「是，加入型錄」：檢查代號重複 → 自動匯入
    const confirmFound = () => {
        if (!found?.code) return
        const d = findDuplicate(found.code, found.name, catalog ?? [])
        if (d) {
            setDup(d)
            return
        }
        start(found.code)
    }

    // 3. 自動匯入（retry：失敗後從失敗的那一步繼續，已建好的型錄不重建）
    const start = async (code: string, retry?: Run) => {
        if (!found) return
        setDup(null)
        const names = [...new Set(found.rows.filter((r) => !r.nameZh).map((r) => r.name))]
        let state: Run = retry
            ? { ...retry, error: null }
            : { code, created: false, step: 'create', zhDone: 0, zhTotal: names.length, zhFound: 0, zhFailed: false, zhMissing: 0, imported: 0, error: null }
        const update = (patch: Partial<Run>) => {
            state = { ...state, ...patch }
            setRun(state)
        }
        leftRef.current = false
        update({})
        window.scrollTo(0, 0)
        try {
            if (!state.created) {
                update({ step: 'create' })
                const data = await postJson('/api/admin/boxes', {
                    code,
                    name: found.name.trim(),
                    releaseDate: new Date(`${found.releaseDate}T00:00`).toISOString(),
                    officialUrl: found.officialUrl ?? '',
                })
                if (!data.success) throw new Error(data.error)
                update({ created: true })
                setCatalog((c) => [...(c ?? []), { code, name: found.name.trim() }])
            }
            if (found.rows.length === 0) {
                update({ step: 'done', imported: 0, zhMissing: 0 })
                rememberBox(code)
                return
            }
            const t = await BoxTask.start(code, 'IMPORT')
            if (isBusyInfo(t)) throw new Error(`這盒正在由 ${busyWho(t)} 處理，等那邊做完再按重試`)
            taskRef.current = t
            update({ step: 'zh', zhDone: 0, zhFound: 0 })
            const zh = new Map<string, string>()
            let failed = false
            for (const part of chunk(names, ZH_BATCH)) {
                if (leftRef.current) throw new Error(LEFT)
                const data = await postJson('/api/admin/import/zh-names', { names: part }).catch(() => ({ success: false }))
                if (data.success) {
                    for (const [jp, name] of Object.entries(data.names as Record<string, string>)) zh.set(jp, name)
                    failed ||= !!data.failed
                } else {
                    failed = true
                }
                update({ zhDone: state.zhDone + part.length, zhFound: zh.size, zhFailed: failed })
                t.setProgress(`中文卡名 ${state.zhDone} / ${state.zhTotal}`)
            }
            if (leftRef.current) throw new Error(LEFT)
            if (!(await t.check())) throw new Error('這台太久沒回應（例如手機螢幕關掉超過 1 分鐘），匯入先停下，按重試從這裡繼續')
            update({ step: 'import' })
            const data = await postJson('/api/admin/import', {
                boxCode: code,
                cardsData: found.rows.map((r) => ({
                    cardNumber: r.cardNumber,
                    name: r.name,
                    nameZh: r.nameZh ?? zh.get(r.name) ?? '',
                    imageUrl: r.imageUrl ?? '',
                    rarities: r.rarities,
                })),
            }, busyHeaders(code))
            if (!data.success) throw new Error(data.error)
            update({ step: 'done', imported: found.rows.length, zhMissing: found.rows.filter((r) => !r.nameZh && !zh.has(r.name)).length })
            rememberBox(code)
        } catch (e) {
            console.error(e)
            update({ error: e instanceof Error && e.message ? e.message : '請確認網路狀態' })
        } finally {
            taskRef.current?.end()
            taskRef.current = null
        }
    }

    // 手動填（wiki 查不到）：代號由手動填欄位決定，可隨時修正
    const manualCode = codeFromQuery(manualCodeInput)
    const createManual = async (code: string) => {
        setDup(null)
        setBusy('建立型錄中…')
        try {
            const data = await postJson('/api/admin/boxes', {
                code,
                name: manualName.trim(),
                releaseDate: new Date(`${manualDate}T00:00`).toISOString(),
                officialUrl: '',
            })
            if (!data.success) {
                await notify(data.error, { title: '加入失敗' })
                return
            }
            rememberBox(code)
            await notify(`${code} 加進型錄了。接著到「型錄與卡表」匯入卡表（貼上 wiki 文字或 JSON）。`)
            resetAll()
            router.push(`/admin/settings/${encodeURIComponent(code)}#import`)
        } catch (e) {
            console.error(e)
            await notify('建立型錄失敗，請確認網路狀態', { title: '加入失敗' })
        } finally {
            setBusy(null)
        }
    }
    const submitManual = () => {
        if (!manualCode || !manualName.trim() || !manualDate) return
        const d = findDuplicate(manualCode, manualName, catalog ?? [])
        if (d) setDup(d)
        else createManual(manualCode)
    }

    // 建立周邊商品（第一層卡套、卡盒、備牌盒等）
    const existingCodes = (catalog ?? []).map((b) => b.code)
    const itemCode = codeFromQuery(itemCodeInput)
    const itemCodeDup = !!itemCode && existingCodes.some((c) => c.toUpperCase() === itemCode.toUpperCase())
    const pickItemPreset = (preset: { name: string; code: string } | null) => {
        if (!preset) {
            setItemPreset('__custom__')
            setItemName('')
            setItemCodeInput(uniqueBoxCode('ITEM', existingCodes))
            return
        }
        setItemPreset(preset.code)
        setItemName(preset.name)
        setItemCodeInput(uniqueBoxCode(preset.code, existingCodes))
    }
    const submitItem = async () => {
        if (!itemCode || !itemName.trim() || itemCodeDup || busy || catalog === null) return
        setBusy('建立周邊中…')
        try {
            const data = await postJson('/api/admin/boxes', {
                mode: 'ITEM',
                category: 'ACCESSORY',
                code: itemCode,
                name: itemName.trim(),
            })
            if (!data.success) {
                await notify(data.error, { title: '建立失敗' })
                return
            }
            rememberBox(itemCode)
            resetAll()
            setItemName('')
            setItemCodeInput('')
            setItemPreset(null)
            router.push(`/admin/settings/${encodeURIComponent(itemCode)}#cards`)
        } catch (e) {
            console.error(e)
            await notify('建立失敗，請確認網路狀態', { title: '建立失敗' })
        } finally {
            setBusy(null)
        }
    }

    const leave = (href: string) => {
        resetAll()
        router.push(href)
    }

    const summary = found ? rowsSummary(found.rows) : null
    const percent = run ? progressPercent(run.step, run.zhDone, run.zhTotal) : 0
    const stepLabels = ['簡稱', '確認是這盒', '自動匯入']

    return (
        <main className="min-h-screen bg-gray-100 pb-16 text-gray-800">
            <AdminHeader
                title="＋ 新增型錄 / 周邊"
                subtitle={mode === 'ITEM' ? '建立第一層卡套、卡盒、備牌盒等周邊' : '只要打簡稱，代號、名稱、發售日、卡表自動帶入'}
                backHref="/admin"
            />
            <div className="max-w-2xl mx-auto p-4 space-y-4">
                {/* 還未進入卡盒確認／匯入流程時，可自由切換「遊戲王卡盒型錄」或「周邊商品」 */}
                {!found && !run && (
                    <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="新增項目類型">
                        <button
                            type="button"
                            role="radio"
                            aria-checked={mode === 'CATALOG'}
                            onClick={() => setMode('CATALOG')}
                            className={`rounded-xl border-2 p-3 text-left transition ${
                                mode === 'CATALOG' ? 'border-emerald-600 bg-emerald-50/60' : 'border-slate-200 bg-white hover:bg-slate-50'
                            }`}
                        >
                            <span className="block text-sm font-black text-slate-800">🃏 遊戲王卡盒型錄</span>
                            <span className="block text-[11px] text-gray-500 mt-0.5">打簡稱自動抓卡表，可單卡預購與上露天</span>
                        </button>
                        <button
                            type="button"
                            role="radio"
                            aria-checked={mode === 'ITEM'}
                            onClick={() => setMode('ITEM')}
                            className={`rounded-xl border-2 p-3 text-left transition ${
                                mode === 'ITEM' ? 'border-emerald-600 bg-emerald-50/60' : 'border-slate-200 bg-white hover:bg-slate-50'
                            }`}
                        >
                            <span className="block text-sm font-black text-slate-800">📦 周邊型錄</span>
                            <span className="block text-[11px] text-gray-500 mt-0.5">第一層卡套、卡盒、備牌盒等，批量上露天</span>
                        </button>
                    </div>
                )}

                {mode === 'CATALOG' && (
                    <ol className="flex gap-1 text-[11px]" aria-label="步驟">
                        {stepLabels.map((l, i) => (
                            <li
                                key={l}
                                aria-current={i === step ? 'step' : undefined}
                                className={`flex-1 text-center py-1.5 rounded-full ${
                                    i === step ? 'bg-slate-800 text-white font-bold' : i < step ? 'bg-emerald-100 text-emerald-800' : 'bg-white text-gray-500'
                                }`}
                            >
                                {i < step ? '✓' : i + 1} {l}
                            </li>
                        ))}
                    </ol>
                )}

                {/* 周邊商品建立表單 */}
                {mode === 'ITEM' && !found && !run && (
                    <section className="space-y-3">
                        <h1 className="text-2xl font-black">要新增哪一種周邊？</h1>
                        <div className="bg-white rounded-xl p-4 border border-slate-200 space-y-4">
                            <div className="space-y-2">
                                <p className="text-xs font-bold text-slate-600">常見分類（點一下快速帶入）</p>
                                <div className="flex flex-wrap gap-2">
                                    {ITEM_PRESETS.map((p) => (
                                        <button
                                            key={p.code}
                                            type="button"
                                            onClick={() => pickItemPreset(p)}
                                            className={`text-xs px-3 py-1.5 rounded-full border font-bold ${
                                                itemPreset === p.code ? 'bg-slate-800 border-slate-800 text-white' : 'bg-slate-50 border-slate-300 hover:bg-slate-100'
                                            }`}
                                        >
                                            {p.name}
                                        </button>
                                    ))}
                                    <button
                                        type="button"
                                        onClick={() => pickItemPreset(null)}
                                        className={`text-xs px-3 py-1.5 rounded-full border font-bold ${
                                            itemPreset === '__custom__' ? 'bg-slate-800 border-slate-800 text-white' : 'bg-white border-dashed border-slate-300 text-slate-600 hover:bg-slate-50'
                                        }`}
                                    >
                                        自訂…
                                    </button>
                                </div>
                            </div>

                            <label className="block space-y-1 text-xs text-gray-600">
                                <span className="font-bold text-slate-700">名稱（例如：第一層卡套、卡盒、備牌盒）</span>
                                <input
                                    value={itemName}
                                    onChange={(e) => setItemName(e.target.value)}
                                    maxLength={100}
                                    placeholder="例：第一層卡套"
                                    className="w-full text-sm font-bold border rounded-lg px-3 py-2 bg-gray-50"
                                />
                            </label>

                            <label className="block space-y-1 text-xs text-gray-600">
                                <span className="font-bold text-slate-700">代號（網址與清單辨識用，限英數字、- 和 _）</span>
                                <input
                                    value={itemCodeInput}
                                    onChange={(e) => setItemCodeInput(e.target.value)}
                                    maxLength={32}
                                    placeholder="例：SLEEVE-1、DECKBOX、SIDEBOX"
                                    className="w-full text-sm font-bold uppercase border rounded-lg px-3 py-2 bg-gray-50"
                                />
                            </label>
                            {itemCodeInput.trim() && !itemCode && (
                                <p className="text-xs text-red-600">代號只能有英數字、- 和 _（最多 32 字）。</p>
                            )}
                            {itemCode && itemCodeDup && (
                                <p className="text-xs text-red-600">代號 <strong>{itemCode}</strong> 已經存在，請換一個代號。</p>
                            )}
                            {itemCode && !itemCodeDup && (
                                <p className="text-[11px] text-emerald-700">
                                    建立代號：<strong>{itemCode}</strong>
                                </p>
                            )}

                            <p className="text-[11px] text-gray-500 bg-slate-50 rounded-lg p-2.5 leading-relaxed">
                                建立後會進到「商品清單」新增各款商品、款式與照片。上架露天時預設使用類別編號 <strong>{RUTEN_CATEGORY_ACCESSORY}</strong>（紙牌週邊），導出前隨時可改。
                            </p>

                            <button
                                type="button"
                                onClick={submitItem}
                                disabled={!itemCode || itemCodeDup || !itemName.trim() || !!busy || catalog === null}
                                className="w-full bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl py-3 text-sm font-bold disabled:opacity-40"
                            >
                                {busy ?? '建立，去新增商品 →'}
                            </button>
                        </div>
                    </section>
                )}

                {/* 1. 簡稱（卡盒型錄） */}
                {mode === 'CATALOG' && !found && !run && (
                    <section className="space-y-3">
                        <h1 className="text-2xl font-black">要加入哪一盒？</h1>
                        <p className="flex items-center gap-2 bg-white rounded-xl px-3 py-2.5 text-xs">
                            <span className="text-gray-500">遊戲</span>
                            <strong>遊戲王 OCG（日版）</strong>
                            <span className="ml-auto text-[11px] text-gray-500">目前只支援這個</span>
                        </p>
                        <p className="text-xs text-gray-600 leading-relaxed">
                            打卡盒簡稱（卡號開頭）就好，例如 <strong>RV02</strong>、<strong>IMPH</strong>。也可以打英文或日文名稱。
                        </p>
                        <div className="flex gap-2">
                            <input
                                value={query}
                                onChange={(e) => setQuery(e.target.value)}
                                onKeyDown={(e) => {
                                    if (e.key === 'Enter' && !e.nativeEvent.isComposing) search()
                                }}
                                placeholder="RV02"
                                aria-label="卡盒簡稱或名稱"
                                autoFocus
                                className="flex-1 min-w-0 text-lg font-bold border-2 border-slate-800 rounded-xl px-3 py-2.5 bg-white"
                            />
                            <button
                                onClick={search}
                                disabled={!query.trim() || !!busy}
                                className="shrink-0 bg-emerald-600 hover:bg-emerald-700 text-white font-bold px-5 rounded-xl disabled:opacity-40"
                            >
                                查詢
                            </button>
                        </div>
                        {busy && <p className="text-sm text-gray-500 animate-pulse">{busy}</p>}
                        {!packs && !notFound && !busy && (
                            <p className="text-xs text-gray-600 bg-white rounded-xl p-3 leading-relaxed">
                                查到後會自動帶入：卡盒代號、名稱、發售日，以及卡表（日文卡名、稀有度、中文卡名）。你只要確認「是不是這盒」。
                            </p>
                        )}

                        {/* 查到好幾盒 */}
                        {packs && (
                            <div className="space-y-2">
                                <h2 className="text-lg font-black">查到 {packs.length} 盒，是哪一盒？</h2>
                                {packs.map((p) => (
                                    <button
                                        key={p.url}
                                        onClick={() => load(p)}
                                        disabled={!!busy}
                                        className="w-full flex items-center gap-2 bg-white rounded-xl border p-3 text-left hover:bg-slate-50 disabled:opacity-50"
                                    >
                                        <span className="flex-1 min-w-0 text-sm font-bold">{p.title}</span>
                                        <span className="shrink-0 text-xs font-bold text-emerald-700">選這個 →</span>
                                    </button>
                                ))}
                            </div>
                        )}

                        {/* 查不到：手動填 */}
                        {notFound && (
                            <div className="space-y-3">
                                <p className="bg-red-50 border border-red-200 text-red-800 rounded-xl p-3 text-sm">
                                    wiki 查不到「{notFound}」。打錯了的話改上面的字再查一次；是 wiki 還沒收錄的新盒，可以手動填。
                                </p>
                                {!manual ? (
                                    <button
                                        onClick={() => {
                                            setManualCodeInput(query.trim())
                                            setManual(true)
                                        }}
                                        className="w-full border border-slate-300 bg-white rounded-xl py-2.5 text-sm font-bold"
                                    >
                                        手動填
                                    </button>
                                ) : (
                                    <section className="bg-white rounded-xl p-4 space-y-3 text-xs text-gray-600">
                                        <label className="block space-y-1">
                                            <span>卡盒代號（英數字、- 和 _，最多 32 字）</span>
                                            <input
                                                value={manualCodeInput}
                                                onChange={(e) => setManualCodeInput(e.target.value)}
                                                maxLength={32}
                                                placeholder="例：DP29、AC04"
                                                className="w-full text-sm font-bold uppercase border rounded-lg px-2 py-1.5 bg-gray-50"
                                            />
                                        </label>
                                        {manualCode ? (
                                            <p className="text-[11px] text-emerald-700">建立代號：<strong>{manualCode}</strong></p>
                                        ) : (
                                            <p className="text-red-600">代號只能有英數字、- 和 _（最多 32 字），請修改上方代號欄位。</p>
                                        )}
                                        <label className="block space-y-1">
                                            <span>名稱</span>
                                            <input
                                                value={manualName}
                                                onChange={(e) => setManualName(e.target.value)}
                                                maxLength={100}
                                                className="w-full text-sm border rounded-lg px-2 py-1.5 bg-gray-50"
                                            />
                                        </label>
                                        <label className="block space-y-1">
                                            <span>發售日</span>
                                            <input type="date" value={manualDate} onChange={(e) => setManualDate(e.target.value)} className="w-full text-sm border rounded-lg px-2 py-1.5 bg-gray-50" />
                                        </label>
                                        <p className="text-[11px] text-gray-500">卡表加入後在「型錄與卡表」用貼上 wiki 文字或 JSON 匯入。</p>
                                        <button
                                            onClick={submitManual}
                                            disabled={!manualCode || !manualName.trim() || !manualDate || !!busy || catalog === null}
                                            className="w-full bg-slate-800 text-white rounded-xl py-3 text-sm font-bold disabled:opacity-40"
                                        >
                                            加入型錄，去匯入卡表
                                        </button>
                                    </section>
                                )}
                            </div>
                        )}
                    </section>
                )}

                {/* 2. 是這盒嗎？ */}
                {found && !run && summary && (
                    <section className="space-y-3">
                        <h1 className="text-2xl font-black">是這盒嗎？</h1>
                        <div className="bg-white rounded-2xl border-2 border-emerald-600 p-4 space-y-2">
                            <p className="flex items-baseline gap-2">
                                <strong className="text-3xl font-black">{found.code ?? '—'}</strong>
                                <span className="text-[11px] text-gray-500">卡盒代號（照 wiki，不能改）</span>
                            </p>
                            {editName ? (
                                <input
                                    value={found.name}
                                    onChange={(e) => setFound({ ...found, name: e.target.value })}
                                    maxLength={100}
                                    aria-label="名稱"
                                    className="w-full text-sm font-bold border rounded-lg px-2 py-1.5"
                                />
                            ) : (
                                <p className="text-base font-bold">{found.name}</p>
                            )}
                            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
                                <dt className="text-gray-500">發售日</dt>
                                <dd>
                                    {found.releaseDate && !editName ? (
                                        found.releaseDate.replaceAll('-', '/')
                                    ) : (
                                        <input
                                            type="date"
                                            value={found.releaseDate}
                                            onChange={(e) => setFound({ ...found, releaseDate: e.target.value })}
                                            aria-label="發售日"
                                            className="border rounded px-1.5 py-0.5"
                                        />
                                    )}
                                    {!found.releaseDate && <span className="ml-1 text-amber-700">wiki 沒寫，請填</span>}
                                </dd>
                                <dt className="text-gray-500">卡表</dt>
                                <dd>
                                    {summary.cards} 張・{summary.items} 個品項（已讀到，還沒匯入）
                                </dd>
                                <dt className="text-gray-500">來源</dt>
                                <dd>
                                    <a href={found.pack.url} target="_blank" rel="noreferrer" className="text-emerald-700 underline">
                                        遊戯王カードWiki 的頁面 ↗
                                    </a>
                                </dd>
                            </dl>
                            {found.rows.length > 0 && (
                                <p className="flex flex-wrap gap-1 text-[11px] text-gray-600">
                                    {found.rows.slice(0, 3).map((r) => (
                                        <span key={r.cardNumber} className="bg-gray-100 rounded px-1.5 py-0.5">
                                            {r.cardNumber} {r.name}
                                        </span>
                                    ))}
                                    {found.rows.length > 3 && <span className="bg-gray-100 rounded px-1.5 py-0.5">…還有 {found.rows.length - 3} 張</span>}
                                </p>
                            )}
                            {found.rows.length === 0 && <p className="text-xs text-amber-700">這個頁面沒有讀到卡表，加入後到「型錄與卡表」自己匯入。</p>}
                            {!found.code && <p className="text-xs text-red-600">讀不到卡盒代號（wiki 沒寫略號、卡號也看不出來），沒辦法自動加入，請換一盒或回報。</p>}
                        </div>
                        <div className="flex gap-2">
                            <button onClick={() => resetAll(true)} className="flex-1 bg-white border border-slate-300 rounded-xl py-3 text-sm font-bold">
                                不是，重查
                            </button>
                            <button
                                onClick={confirmFound}
                                disabled={!found.code || !found.name.trim() || !found.releaseDate || catalog === null}
                                className="flex-1 bg-slate-800 text-white rounded-xl py-3 text-sm font-bold disabled:opacity-40"
                            >
                                是，加入型錄
                            </button>
                        </div>
                        {!editName && (
                            <button onClick={() => setEditName(true)} className="block mx-auto text-xs text-emerald-700 underline">
                                名稱要改？展開修改（代號照 wiki，不能改）
                            </button>
                        )}
                    </section>
                )}

                {/* 3. 自動匯入 */}
                {run && found && (
                    <section className="space-y-3">
                        {run.step !== 'done' ? (
                            <div className="bg-white rounded-2xl p-4 space-y-3 shadow-sm">
                                <p className="font-bold">正在加入 {run.code}…</p>
                                <div>
                                    <div className="flex justify-between text-xs mb-1">
                                        <span>
                                            {run.step === 'create'
                                                ? '建立型錄'
                                                : run.step === 'zh'
                                                  ? `查中文卡名 ${run.zhDone} / ${run.zhTotal} 張`
                                                  : `匯入卡表 ${found.rows.length} 張`}
                                        </span>
                                        <strong>{percent}%</strong>
                                    </div>
                                    <div className="h-2.5 rounded-full bg-gray-200 overflow-hidden" role="progressbar" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}>
                                        <div className="h-full bg-emerald-600 transition-all" style={{ width: `${percent}%` }} />
                                    </div>
                                </div>
                                <ul className="text-sm divide-y">
                                    {(
                                        [
                                            ['create', '建立型錄（代號・名稱・發售日）'],
                                            ['zh', '查中文卡名'],
                                            ['import', `匯入卡表 ${summary?.cards ?? 0} 張・${summary?.items ?? 0} 個品項`],
                                        ] as const
                                    ).map(([k, label], i) => {
                                        const order = ['create', 'zh', 'import', 'done'].indexOf(run.step)
                                        const state = i < order ? 'ok' : i === order ? 'run' : 'todo'
                                        return (
                                            <li key={k} className="flex items-center gap-2 py-2">
                                                <span
                                                    className={`w-5 h-5 rounded-full text-[11px] font-bold flex items-center justify-center ${
                                                        state === 'ok' ? 'bg-emerald-600 text-white' : state === 'run' ? 'bg-slate-800 text-white' : 'bg-gray-200'
                                                    }`}
                                                >
                                                    {state === 'ok' ? '✓' : state === 'run' ? '…' : ''}
                                                </span>
                                                {label}
                                            </li>
                                        )
                                    })}
                                </ul>
                                {run.error ? (
                                    <div className="bg-red-50 border border-red-200 text-red-800 rounded-lg p-3 text-xs space-y-2">
                                        <p>
                                            <strong>中途失敗：</strong>
                                            {run.error}
                                        </p>
                                        <p>{run.created ? `型錄 ${run.code} 已建好，卡表還沒匯入。` : '型錄還沒建立。'}</p>
                                        <div className="flex gap-2">
                                            <button onClick={() => start(run.code, run)} className="flex-1 bg-slate-800 text-white rounded-lg py-2 font-bold">
                                                重試
                                            </button>
                                            {run.created ? (
                                                <button
                                                    onClick={() => leave(`/admin/settings/${encodeURIComponent(run.code)}?wiki=${encodeURIComponent(found.pack.url)}#import`)}
                                                    className="flex-1 bg-white border rounded-lg py-2 font-bold"
                                                >
                                                    到型錄與卡表自己匯入
                                                </button>
                                            ) : (
                                                <button
                                                    onClick={() => setRun(null)}
                                                    className="flex-1 bg-white border rounded-lg py-2 font-bold"
                                                >
                                                    返回修改
                                                </button>
                                            )}
                                        </div>
                                    </div>
                                ) : (
                                    <div className="bg-red-50 border border-red-200 text-red-800 rounded-lg p-3 text-xs leading-relaxed">
                                        <strong>請停在這個畫面直到完成</strong>
                                        <br />
                                        現在離開或關掉：
                                        <br />・型錄會建好，但卡表沒匯入，要到「型錄與卡表」自己再匯入一次
                                        <br />・沒查完的卡沒有中文卡名
                                        <br />・看不到完成後「要留意」的清單
                                    </div>
                                )}
                            </div>
                        ) : (
                            <div className="bg-white rounded-2xl p-4 space-y-3 shadow-sm">
                                <p className="text-lg font-black text-emerald-700">✓ {run.code} 加進型錄了</p>
                                <p className="text-sm text-gray-600">
                                    {summary?.cards ?? 0} 張卡・{summary?.items ?? 0} 個品項・中文卡名 {found.rows.length - run.zhMissing} 張
                                </p>
                                {(() => {
                                    const missingZh = run.zhMissing
                                    const notes = [
                                        missingZh > 0 && `${missingZh} 張沒有中文卡名（${run.zhFailed ? '百鴿查詢有失敗，可以到卡表補查' : '百鴿還沒收錄'}）`,
                                        summary && summary.unknown.length > 0 && `不認得的稀有度照原文建立：${summary.unknown.join('、')}`,
                                        found.skipped.length > 0 && `wiki 上有 ${found.skipped.length} 行看起來像卡片但沒認出來，沒有匯入`,
                                    ].filter(Boolean)
                                    return notes.length > 0 ? (
                                        <div className="bg-amber-50 border border-amber-300 text-amber-900 rounded-lg p-3 text-xs leading-relaxed">
                                            要留意：
                                            {notes.map((n) => (
                                                <span key={String(n)} className="block">
                                                    ・{n}
                                                </span>
                                            ))}
                                            <button
                                                type="button"
                                                onClick={() => leave(`/admin/settings/${encodeURIComponent(run.code)}#cards`)}
                                                className="underline font-bold"
                                            >
                                                到型錄與卡表看看 →
                                            </button>
                                        </div>
                                    ) : null
                                })()}
                                <p className="text-xs text-gray-500">接著要賣的話：</p>
                                <div className="flex gap-2">
                                    <button onClick={() => leave(`/admin/sell/${encodeURIComponent(run.code)}?kind=preorder`)} className="flex-1 bg-emerald-600 text-white rounded-xl py-3 text-sm font-bold">
                                        單卡預購
                                    </button>
                                    <button onClick={() => leave(`/admin/sell/${encodeURIComponent(run.code)}?kind=stock`)} className="flex-1 bg-white border-2 border-slate-800 rounded-xl py-3 text-sm font-bold">
                                        上架露天
                                    </button>
                                </div>
                                <button onClick={() => leave(adminHome(run.code))} className="w-full text-sm text-emerald-700 underline py-1">
                                    先不賣，回到這盒
                                </button>
                            </div>
                        )}
                    </section>
                )}
            </div>

            {/* 代號重複 */}
            {dup && (
                <div className="fixed inset-0 z-40 bg-black/40 flex items-end sm:items-center justify-center p-4" role="dialog" aria-modal="true" aria-labelledby="dup-title">
                    <div className="bg-white rounded-2xl shadow-xl w-full max-w-sm p-5 space-y-4">
                        {dup.kind === 'same' ? (
                            <>
                                <h2 id="dup-title" className="font-bold">
                                    {dup.box.code} 已經在型錄裡
                                </h2>
                                <p className="text-sm">
                                    型錄裡的 <strong>{dup.box.code} {dup.box.name}</strong> 名稱跟這次查到的一樣，應該是同一盒。
                                </p>
                                <div className="space-y-2">
                                    <button onClick={() => leave(adminHome(dup.box.code))} className="w-full bg-slate-800 text-white rounded-lg py-2.5 text-sm font-bold">
                                        打開這盒
                                    </button>
                                    {found && !manual && (
                                        <button
                                            onClick={() => leave(`/admin/settings/${encodeURIComponent(dup.box.code)}?wiki=${encodeURIComponent(found.pack.url)}#import`)}
                                            className="w-full border border-slate-300 rounded-lg py-2.5 text-sm font-bold"
                                        >
                                            用這次讀到的卡表更新它（先預覽）
                                        </button>
                                    )}
                                    <button onClick={() => setDup(null)} className="w-full text-xs text-gray-500 py-1">
                                        取消
                                    </button>
                                </div>
                            </>
                        ) : (
                            <>
                                <h2 id="dup-title" className="font-bold text-amber-700">
                                    代號 {dup.box.code} 已經被別盒用了
                                </h2>
                                <p className="text-sm">
                                    型錄裡的 {dup.box.code} 是 <strong>{dup.box.name}</strong>，跟這次的不一樣。這盒會自動用下一個代號：
                                </p>
                                <p className="bg-gray-100 rounded-lg px-3 py-2 text-xl font-black">{dup.next}</p>
                                <p className="text-[11px] text-gray-500">代號由系統決定，不能自己取（原代號後面加 -2、-3…）</p>
                                <div className="space-y-2">
                                    <button
                                        onClick={() => (manual ? createManual(dup.next) : start(dup.next))}
                                        className="w-full bg-slate-800 text-white rounded-lg py-2.5 text-sm font-bold"
                                    >
                                        用 {dup.next} 加入
                                    </button>
                                    <button onClick={() => leave(adminHome(dup.box.code))} className="w-full border border-slate-300 rounded-lg py-2.5 text-sm font-bold">
                                        其實是同一盒，打開 {dup.box.code}
                                    </button>
                                    <button onClick={() => setDup(null)} className="w-full text-xs text-gray-500 py-1">
                                        取消
                                    </button>
                                </div>
                            </>
                        )}
                    </div>
                </div>
            )}
        </main>
    )
}
