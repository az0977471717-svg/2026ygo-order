'use client'

import Link from 'next/link'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useParams, useRouter } from 'next/navigation'
import { getBoxStatusBadge } from '@/lib/box/box-status'
import AdminHeader, { adminHome } from '@/app/admin/_components/admin-header'
import { notifyAdminNavChanged } from '@/app/admin/_components/admin-nav'
import { ask, notify } from '@/app/_components/dialog'
import CardManager from './card-manager'
import CardImporter from './card-importer'
import LeftoverSaleToggle from '@/app/admin/_components/leftover-sale-toggle'
import { WIKI_ORIGIN } from '@/lib/box/wiki-search'
import { parseOfficialUrl } from '@/lib/box/official-url'
import OfficialUrlField from '@/app/admin/_components/official-url-field'
import { busyHeaders } from '@/app/admin/_components/box-task'
import { busyWho, lastSeenText, taskLabel, type BusyInfo } from '@/lib/box/box-busy-rules'
import { hasWikiImport, isItemMode } from '@/lib/box/category'

// 區塊錨點（後台首頁流程進度會連過來）：#publish、#info、#leftover、#archive／#catalog、#import、#delete
// 分兩個分頁：
// - 🕒 預購設定（單卡預購的事）：公開給玩家、預購時間（#info）、結束與進階操作（剩卡加購 / 結束這次預購）
// - 🃏 型錄與卡表（型錄的事）：型錄資料（名稱 / 發售日 / 官方商品頁，#catalog）、匯入卡表、卡片管理、刪除這個型錄
// 沒有單卡預購的卡盒（只在型錄或只上露天）只有「型錄與卡表」，不顯示分頁
// 單卡預購建立時可以先不公開（準備中），玩家看不到，準備好後按「公開給玩家」
// - 網址 #cards、#catalog、#import、#delete 開型錄與卡表，其他錨點開預購設定；沒有錨點時，還沒有卡片的卡盒先開型錄與卡表
// 依卡盒狀態決定哪些區塊展開，其他收成一行摘要（點開才看得到內容）：
// - 預購時間：準備中展開（最常改），其他狀態收起；型錄資料：收起
// - 匯入卡表：還沒有卡片時展開，有卡片後收起
// - 結束與進階操作：收起（網址帶 #archive 等錨點時展開）
// - 網址帶錨點進來（例如 #archive）時，展開對應的區塊再捲過去
// - 選了 wiki 卡盒進來（?wiki=網址）：開卡表分頁、展開匯入卡表並自動讀取預覽；網址參數用過就拿掉，重新整理不會再讀

// 收合區塊：標題列一直顯示（附摘要），點標題列展開 / 收起
function Fold({
    id,
    title,
    summary,
    open,
    onToggle,
    tone = 'slate',
    children,
}: {
    id?: string
    title: React.ReactNode
    summary?: React.ReactNode
    open: boolean
    onToggle: () => void
    tone?: 'slate' | 'red'
    children: React.ReactNode
}) {
    return (
        <section id={id} className={`scroll-mt-32 bg-white rounded-xl shadow-sm border ${tone === 'red' ? 'border-red-200' : 'border-slate-200'}`}>
            <button onClick={onToggle} aria-expanded={open} className="w-full flex items-start gap-2 px-5 py-4 text-left">
                <span className="flex-1 min-w-0">
                    <span className={`block font-bold text-sm ${tone === 'red' ? 'text-red-700' : 'text-slate-700'}`}>{title}</span>
                    {!open && summary && <span className="block mt-0.5 text-xs text-gray-500">{summary}</span>}
                </span>
                <span className="shrink-0 text-xs text-gray-400">{open ? '收合 ▲' : '展開 ▼'}</span>
            </button>
            {open && <div className="border-t px-5 py-4 space-y-3">{children}</div>}
        </section>
    )
}

type Tab = 'settings' | 'cards'
const ADVANCED_ANCHORS = ['leftover', 'archive']
const CARDS_ANCHORS = ['cards', 'catalog', 'import', 'delete']

// Date → <input type="datetime-local"> 需要的本地時間字串（YYYY-MM-DDTHH:mm）
// 沒有時間（直接上露天的販售）回傳空字串
function toLocalInput(value: string | Date | null) {
    if (value === null) return ''
    const d = new Date(value)
    const pad = (n: number) => String(n).padStart(2, '0')
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

async function loadBox(code: string): Promise<{ box: any; error: string }> {
    try {
        const res = await fetch(`/api/admin/boxes/${encodeURIComponent(code)}`)
        const data = await res.json()
        return data.success ? { box: data.box, error: '' } : { box: null, error: data.error }
    } catch (e) {
        console.error(e)
        return { box: null, error: '載入失敗，請稍後再試' }
    }
}

export default function Settings() {
    const { code } = useParams<{ code: string }>()
    const router = useRouter()
    const [box, setBox] = useState<any>(null)
    const [error, setError] = useState('')
    const [loading, setLoading] = useState(true)
    const [nameInput, setNameInput] = useState('')
    const [releaseInput, setReleaseInput] = useState('')
    const [officialInput, setOfficialInput] = useState('')
    const [openAtInput, setOpenAtInput] = useState('')
    const [closeAtInput, setCloseAtInput] = useState('')
    // 「設為現在」：不用手動對分鐘；儲存時送 closeNow，截止時間由伺服器用收到時自己的時間
    const [closeNow, setCloseNow] = useState(false)
    const [busy, setBusy] = useState(false)
    // 匯入後讓卡片管理重新載入
    const [cardsVersion, setCardsVersion] = useState(0)
    const [deleteConfirm, setDeleteConfirm] = useState('')
    const [deleteOpen, setDeleteOpen] = useState(false)
    // 長時間操作進行中（補參考卡圖 / 讀取或匯入卡表）：這頁其他會改卡片或型錄的操作先鎖住，只剩那個操作自己的「停止」
    const [cardTask, setCardTask] = useState<'補參考卡圖' | '檢查卡表' | null>(null)
    const [importing, setImporting] = useState(false)
    const filling = cardTask === '補參考卡圖'
    // 別台裝置正在補參考卡圖 / 匯入（伺服器登記，lib/box/box-busy）：每 15 秒、回到這個分頁時看一次；
    // 這段期間這盒的型錄和卡片先不能改（伺服器也會擋），做完自動恢復並重新載入卡片
    const [otherBusy, setOtherBusy] = useState<BusyInfo | null>(null)
    const otherBusyRef = useRef<BusyInfo | null>(null)
    const checkBusy = useCallback(async () => {
        const d = await fetch(`/api/admin/boxes/${encodeURIComponent(code)}/busy`, { headers: busyHeaders(code) })
            .then((r) => r.json())
            .catch(() => null)
        if (!d?.success) return
        const next: BusyInfo | null = d.busy && !d.busy.mine ? d.busy : null
        if (otherBusyRef.current && !next) setCardsVersion((v) => v + 1)
        otherBusyRef.current = next
        setOtherBusy(next)
    }, [code])
    useEffect(() => {
        const first = setTimeout(checkBusy, 0)
        const timer = setInterval(checkBusy, 15_000)
        const onVisible = () => document.visibilityState === 'visible' && checkBusy()
        document.addEventListener('visibilitychange', onVisible)
        return () => {
            clearTimeout(first)
            clearInterval(timer)
            document.removeEventListener('visibilitychange', onVisible)
        }
    }, [checkBusy])
    const locked = !!cardTask || importing || !!otherBusy
    // 區塊展開狀態：第一次載入時依卡盒狀態與網址錨點決定，之後重新載入不動
    const [infoOpen, setInfoOpen] = useState(false)
    const [catalogOpen, setCatalogOpen] = useState(false)
    const [importOpen, setImportOpen] = useState(false)
    const [advancedOpen, setAdvancedOpen] = useState(false)
    // 分頁：預購設定（公開、預購時間、結束與進階操作）/ 型錄與卡表（型錄資料、匯入卡表、卡片管理、刪除）
    const [tab, setTab] = useState<Tab>('settings')
    // 新增卡盒時選的 wiki 卡盒頁面：匯入卡表自動讀取一次
    const [autoWikiUrl, setAutoWikiUrl] = useState<string | null>(null)
    const initialized = useRef(false)

    // 切分頁時把分頁記在網址（#cards），重新整理後停在同一頁
    const switchTab = (t: Tab) => {
        setTab(t)
        window.history.replaceState(null, '', t === 'cards' ? '#cards' : window.location.pathname + window.location.search)
    }

    const apply = (result: Awaited<ReturnType<typeof loadBox>>, preserveInputs = false) => {
        const b = result.box
        if (b && !initialized.current) {
            initialized.current = true
            const anchor = decodeURIComponent(window.location.hash.slice(1))
            const wiki = new URLSearchParams(window.location.search).get('wiki')
            const autoWiki = wiki?.startsWith(`${WIKI_ORIGIN}/`) ? wiki : null
            if (wiki !== null) window.history.replaceState(null, '', window.location.pathname + window.location.hash)
            setAutoWikiUrl(autoWiki)
            // 網址錨點決定分頁；沒有錨點時，還沒有卡片就先到卡表分頁
            setTab(b.kind !== 'PREORDER' || autoWiki || CARDS_ANCHORS.includes(anchor) || (!anchor && b.cardCount === 0) ? 'cards' : 'settings')
            setInfoOpen(b.status === 'DRAFT' || anchor === 'info')
            setCatalogOpen(anchor === 'catalog')
            setImportOpen(!!autoWiki || b.cardCount === 0 || anchor === 'import')
            setAdvancedOpen(ADVANCED_ANCHORS.includes(anchor))
            setDeleteOpen(anchor === 'delete')
        }
        setBox(b)
        setError(result.error)
        if (!preserveInputs) {
            setNameInput(b?.name ?? '')
            setOfficialInput(b?.officialUrl ?? '')
            setReleaseInput(b ? toLocalInput(b.releaseDate).slice(0, 10) : '')
            setOpenAtInput(b ? toLocalInput(b.openAt) : '')
            setCloseAtInput(b ? toLocalInput(b.closeAt) : '')
            setCloseNow(false)
        }
        setLoading(false)
    }
    const reload = async () => apply(await loadBox(code))
    // 卡片異動時只更新卡盒摘要與張數，不覆蓋還沒儲存的型錄表單輸入
    const reloadMeta = async () => apply(await loadBox(code), true)

    useEffect(() => {
        let ignore = false
        loadBox(code).then((r) => {
            if (!ignore) apply(r)
        })
        return () => {
            ignore = true
        }
    }, [code])

    // 從後台首頁的流程進度點進來（網址帶 #import、#publish、#archive…）：資料載入後才有該區塊，載入完再捲過去
    useEffect(() => {
        if (loading) return
        const id = decodeURIComponent(window.location.hash.slice(1))
        if (id) document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }, [loading])

    // 執行一個後台操作；成功時顯示訊息（有的話）並重新載入
    const run = async (request: () => Promise<Response>, failLabel: string) => {
        setBusy(true)
        try {
            const res = await request()
            const data = await res.json()
            if (!data.success) {
                await notify(data.error, { title: failLabel })
                return null
            }
            if (data.message) await notify(data.message)
            return data
        } catch (e) {
            console.error(e)
            await notify('請確認網路或伺服器狀態', { title: failLabel })
            return null
        } finally {
            setBusy(false)
        }
    }

    // 型錄 / 周邊資料：周邊只改名稱；卡盒改名稱、發售日、官方商品頁
    const handleSaveCatalog = async () => {
        const itemMode = isItemMode(box)
        if (!nameInput.trim() || (!itemMode && !releaseInput)) {
            await notify(itemMode ? '請填寫名稱！' : '請填寫名稱、發售日！')
            return
        }
        let body: Record<string, string> = { name: nameInput.trim() }
        if (!itemMode) {
            const official = parseOfficialUrl(officialInput)
            if (!official.ok) {
                await notify(official.error)
                return
            }
            body = {
                name: nameInput.trim(),
                releaseDate: new Date(`${releaseInput}T00:00`).toISOString(),
                officialUrl: official.url ?? '',
            }
        }
        const ok = await run(
            () =>
                fetch(`/api/admin/boxes/${encodeURIComponent(code)}`, {
                    method: 'PATCH',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(body),
                }),
            '更新失敗'
        )
        if (ok) {
            await notify(itemMode ? '基本資料已更新！' : '型錄資料已更新！')
            setCatalogOpen(false)
            notifyAdminNavChanged()
            await reload()
        }
    }

    // 預購時間：開放、截止（只送有改的）
    const handleSaveTimes = async () => {
        if (!openAtInput || (!closeAtInput && !closeNow)) {
            await notify('請填寫開放與截止時間！')
            return
        }
        // datetime-local 是瀏覽器本地時間，轉成含時區的 ISO 字串再送出
        const openAt = new Date(openAtInput)
        const closeAt = closeNow ? new Date() : new Date(closeAtInput)
        if (openAt >= closeAt) {
            await notify(closeNow ? '還沒到開放時間，不能設為現在截止！' : '截止時間必須晚於開放時間！')
            return
        }
        if (
            closeNow &&
            !(await ask(`確定現在就截止預購？\n儲存後立即截單，群友就不能再下單或取消，等你公布配卡後才能買剩卡。`, {
                danger: true,
                confirmText: '立即截單',
            }))
        )
            return
        // 時間只送有改的（輸入框只到分鐘，原樣送回會被當成修改，有人下單後會被擋下）
        const openChanged = openAtInput !== toLocalInput(box.openAt)
        const closeChanged = closeNow || closeAtInput !== toLocalInput(box.closeAt)
        if (!openChanged && !closeChanged) {
            setInfoOpen(false)
            return
        }
        const ok = await run(
            () =>
                fetch(`/api/admin/boxes/${encodeURIComponent(code)}`, {
                    method: 'PATCH',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        ...(openChanged ? { openAt: openAt.toISOString() } : {}),
                        // 設為現在：送 closeNow，由伺服器用收到時自己的時間（不受這台電腦的時鐘快慢影響）
                        ...(closeNow ? { closeNow: true } : closeChanged ? { closeAt: closeAt.toISOString() } : {}),
                    }),
                }),
            '更新失敗'
        )
        if (ok) {
            await notify('預購時間已更新！')
            setInfoOpen(false)
            notifyAdminNavChanged()
            await reload()
        }
    }

    const handlePublish = async (publish: boolean) => {
        if (publish && (!box.openAt || !box.closeAt)) {
            await notify('還沒有預購時間：請先在「預購時間」填開放與截止時間，再公開')
            setInfoOpen(true)
            return
        }
        const opens = new Date(box.openAt).toLocaleString()
        // 準備中時曾直接導出露天：公開後群友預購、配卡都用目前的開出張數，露天賣掉的卡要先扣掉
        const exported = publish ? box.rutenExport : null
        if (
            exported &&
            !(await ask(
                `⚠️ 這盒在 ${new Date(exported.at).toLocaleString()} 曾直接導出露天上架（${exported.rows} 項、${exported.qty} 張）。\n\n` +
                    `公開後群友就能預購，開盒配卡會用目前的「開出張數」分配，露天已經賣掉的卡可能被配給群友。\n\n` +
                    `請先到「開盒配卡」確認開出張數，把露天賣掉的張數扣掉。\n\n已經確認過張數了嗎？`,
                { danger: true, confirmText: '已確認' }
            ))
        ) {
            return
        }
        if (publish && (!box.openAt || !box.closeAt)) {
            await notify('請先填好開放預購與截止時間再公開')
            return
        }
        if (publish && box.closeAt && new Date() >= new Date(box.closeAt)) {
            await notify('截止時間已經過了，請先在下方修改預購時間再公開')
            return
        }
        const msg = publish
            ? new Date() < new Date(box.openAt)
                ? `確定公開 ${code} 給玩家？\n還沒到開放時間：玩家在 ${opens} 開放後才會在大廳看到此卡盒並下單，開放前看不到。`
                : `確定公開 ${code} 給玩家？\n玩家會在大廳看到此卡盒，現在就可以下單。`
            : `確定取消公開 ${code}？\n玩家會看不到此卡盒（目前還沒有人下單）。`
        if (!(await ask(msg, { confirmText: publish ? '公開' : '取消公開' }))) return
        const ok = await run(
            () =>
                fetch(`/api/admin/boxes/${encodeURIComponent(code)}/publish`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ publish, confirmRutenExported: !!exported }),
                }),
            publish ? '公開失敗' : '取消公開失敗'
        )
        if (ok) {
            notifyAdminNavChanged()
            await reload()
        }
    }

    // 結束這次單卡預購（結束的販售不再恢復）
    const handleArchive = async () => {
        const risks: string[] = []
        if (box.status === 'DRAFT') {
            risks.push('⚠️ 這盒還在「準備中」，從未公開過預購；單卡預購一盒只能開一次，現在結束後這盒將無法再開啟單卡預購。')
        } else {
            if (box.orderCount > 0 && !box.allocatedAt) {
                risks.push(`⚠️ 這盒已有 ${box.orderCount} 筆訂單，但「還沒公布配卡結果」；結束後群友實際上無法結帳，且不能恢復再開。`)
            } else if (box.orderCount > 0 && !box.pricesLockedAt) {
                risks.push(`⚠️ 這盒已有 ${box.orderCount} 筆訂單，但「價格還沒定版」；結束後群友尚未定版前無法結帳，且不能恢復再開。`)
            }
        }
        const riskPrefix = risks.length > 0 ? `【高風險警告】\n${risks.join('\n')}\n\n` : ''
        const msg = `${riskPrefix}確定結束 ${code} 的單卡預購？\n結束後群友只能結帳（已定版的情況），不能再下單、取消或退卡，大廳也不再顯示；資料全部保留在販售紀錄。\n結束後不能再開單卡預購（一盒一次），剩下的卡可以「上架露天」。`
        if (!(await ask(msg, { title: risks.length > 0 ? '高風險操作確認' : undefined, danger: true, confirmText: '確定結束這次預購' }))) return
        const ok = await run(
            () =>
                fetch(`/api/admin/boxes/${encodeURIComponent(code)}/archive`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ archive: true }),
                }),
            '結束失敗'
        )
        if (ok) {
            notifyAdminNavChanged()
            await reload()
        }
    }

    const handleDelete = async () => {
        const ok = await run(
            () =>
                fetch(`/api/admin/boxes/${encodeURIComponent(code)}`, {
                    method: 'DELETE',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(isItemMode(box) ? { confirmName: deleteConfirm.trim() } : { confirmCode: deleteConfirm.trim() }),
                }),
            '刪除失敗'
        )
        if (ok) {
            notifyAdminNavChanged()
            router.push('/admin')
        }
    }

    if (loading) return <div className="p-8 text-center text-gray-500">載入中...</div>

    if (error || !box) {
        return (
            <main className="min-h-screen bg-gray-100 text-gray-800">
                <AdminHeader title="🗂️ 型錄與卡表" backHref={adminHome(code)} />
                <p className="p-8 text-center text-gray-500">{error || '找不到此卡盒'}</p>
            </main>
        )
    }

    // 沒有單卡預購（只在型錄或只上露天）：只有型錄與卡表
    const pre = box.kind === 'PREORDER'
    const badge = pre ? getBoxStatusBadge(box, undefined, { forAdmin: true }) : { label: '沒有單卡預購', className: 'bg-gray-100 text-gray-700' }
    const isArchived = box.status === 'ARCHIVED'
    const isDraft = box.status === 'DRAFT'
    const field = 'w-full text-sm border rounded-lg px-2 py-1.5 bg-gray-50'
    const closePassed = !!box.closeAt && new Date() >= new Date(box.closeAt)
    // 有人下單後：開放時間不能改；截單後（或已公布配卡）截止時間也不能改；結束後時間全部鎖定
    const hasOrders = box.orderCount > 0
    const openLocked = hasOrders || isArchived
    const closeLocked = isArchived || (hasOrders && (closePassed || !!box.allocatedAt))
    const short = (v: string | null) =>
        v === null
            ? '—'
            : new Date(v).toLocaleString('zh-TW', { hour12: false, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
    const advancedSummary = [
        box.status === 'ALLOCATING' && box.allocatedAt && `剩卡加購：${box.leftoverClosedAt ? '已停售' : '開放中'}`,
        isArchived ? '單卡預購已結束' : '結束這次預購',
    ]
        .filter(Boolean)
        .join('・')

    const itemMode = isItemMode(box)
    const wikiImport = hasWikiImport(box)
    // 刪除確認要打的字：卡盒是代號；周邊型錄的代號自動給、畫面上不顯示，改打名稱
    const deleteTarget = itemMode ? box.name.trim() : box.code

    return (
        <main className="min-h-screen bg-gray-100 pb-12 text-gray-800">
            <AdminHeader
                title={itemMode ? '📦 商品清單' : pre ? (tab === 'settings' ? '🕒 預購設定' : '🃏 型錄與卡表') : '🃏 型錄與卡表'}
                backHref={adminHome(code)}
            />

            <div className="max-w-2xl mx-auto p-4 space-y-4">
                {isArchived && (
                    <div className="bg-gray-200 border border-gray-300 text-gray-700 text-sm p-3 rounded-lg">
                        這盒的單卡預購已結束：群友只能結帳，大廳不顯示。剩下的卡可以在後台首頁「上架露天」。
                    </div>
                )}
                {!pre &&
                    (itemMode ? (
                        <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-sm space-y-2.5">
                            <p className="text-xs text-gray-600">
                                {box.activeStockSaleId
                                    ? `目前有 ${box.cardCount} 項商品，露天上架進行中。新增商品後，到露天導出頁「調整數量」填入數量即可上架。`
                                    : box.cardCount > 0
                                      ? `已建立 ${box.cardCount} 項商品，還沒上架露天。`
                                      : '先在下方新增商品與照片，建好後就能設定數量並導出露天。'}
                            </p>
                            {box.activeStockSaleId ? (
                                <Link
                                    href={`/admin/ruten/${encodeURIComponent(code)}?sale=${box.activeStockSaleId}`}
                                    className="block w-full text-center bg-orange-600 hover:bg-orange-700 text-white text-sm font-bold py-2.5 px-4 rounded-xl"
                                >
                                    🛒 前往露天導出・改數量與定價 →
                                </Link>
                            ) : (
                                box.cardCount > 0 && (
                                    <Link
                                        href={`/admin/sell/${encodeURIComponent(code)}?kind=stock`}
                                        className="block w-full text-center bg-orange-600 hover:bg-orange-700 text-white text-sm font-bold py-2.5 px-4 rounded-xl"
                                    >
                                        🛒 下一步：填數量並上架露天 →
                                    </Link>
                                )
                            )}
                        </div>
                    ) : (
                        <div className="bg-slate-50 border border-slate-200 text-slate-700 text-xs p-3 rounded-lg">
                            這盒沒有單卡預購，這裡是型錄資料與卡表。要賣到
                            <Link href={adminHome(code)} className="mx-1 underline font-bold">
                                後台首頁的這盒
                            </Link>
                            按「賣這盒」。
                        </div>
                    ))}

                {otherBusy ? (
                    <div
                        role="status"
                        style={{ top: 'calc(var(--admin-header-h, 0px) + 8px)' }}
                        className="sticky z-[8] bg-orange-50 border border-orange-300 text-orange-900 text-xs p-3 rounded-lg shadow-sm space-y-1.5"
                    >
                        <p>
                            ⏳ <strong>這盒正在{taskLabel(otherBusy.task)}</strong>
                        </p>
                        <p>
                            {busyWho(otherBusy)}・<span className="text-orange-700">{lastSeenText(otherBusy.until)}</span>
                        </p>
                        <p>那邊做完或按停止前，這盒的型錄和卡片先不能改；做完會自動恢復，不用重新整理。</p>
                        <button type="button" onClick={checkBusy} className="border border-orange-300 bg-white rounded-lg px-3 py-1 font-bold">
                            🔄 重新看狀態
                        </button>
                    </div>
                ) : locked && (
                    <div
                        role="status"
                        style={{ top: 'calc(var(--admin-header-h, 0px) + 8px)' }}
                        className="sticky z-[8] bg-emerald-50 border border-emerald-300 text-emerald-900 text-xs p-3 rounded-lg shadow-sm"
                    >
                        ⏳ <strong>{cardTask ? `${cardTask}中` : '讀取 / 匯入卡表中'}</strong>
                        ：這頁其他操作先暫停，{filling ? '補完或按「停止」' : '做完'}後就能用。
                        {filling && '其他裝置也暫時不能改這盒的型錄和卡片。請留在這頁：離開會停止補圖（已補的保留，之後再按一次從還沒圖的繼續）。'}
                    </div>
                )}

                {/* 分頁：預購設定 / 型錄與卡表（沒有單卡預購時只有型錄與卡表，不顯示分頁）；只有本機任務進行中才鎖分頁，他機忙碌時仍可切去改預購時間 */}
                {pre && (
                <fieldset disabled={!!cardTask || importing} className="min-w-0">
                <div role="tablist" className="flex gap-1 bg-slate-200 p-1 rounded-xl">
                    {(
                        [
                            ['settings', '🕒 預購設定'],
                            ['cards', `🃏 型錄與卡表（${box.cardCount} 張）`],
                        ] as const
                    ).map(([t, label]) => (
                        <button
                            key={t}
                            role="tab"
                            aria-selected={tab === t}
                            onClick={() => switchTab(t)}
                            className={`flex-1 py-2 rounded-lg text-sm font-bold ${tab === t ? 'bg-white text-slate-800 shadow-sm' : 'text-slate-500'}`}
                        >
                            {label}
                        </button>
                    ))}
                </div>
                </fieldset>
                )}

                {pre && (
                <div className={tab === 'settings' ? 'space-y-4' : 'hidden'}>
                {/* 公開給玩家 */}
                {pre && isDraft ? (
                    <section id="publish" className="scroll-mt-32 bg-sky-50 p-5 rounded-xl shadow-sm space-y-3 border border-sky-300">
                        <h2 className="font-bold text-sm text-sky-800">🚀 單卡預購準備中：玩家還看不到此卡盒</h2>
                        <ul className="text-xs text-sky-900 space-y-0.5">
                            <li>
                                {box.cardCount > 0 ? '✅' : '⬜'} 卡片：{box.cardCount} 張
                                {box.cardCount === 0 && (
                                    <button onClick={() => switchTab('cards')} className="ml-1 underline font-bold">
                                        到「型錄與卡表」分頁匯入
                                    </button>
                                )}
                            </li>
                            {box.openAt && box.closeAt ? (
                                <>
                                    <li>
                                        🕒 開放時間：{new Date(box.openAt).toLocaleString()}
                                        {closePassed
                                            ? ''
                                            : new Date() >= new Date(box.openAt)
                                              ? '（公開後馬上可以下單）'
                                              : '（公開後，到開放時間玩家才會在大廳看到）'}
                                    </li>
                                    <li className={closePassed ? 'text-red-700 font-bold' : ''}>
                                        🕒 截止時間：{new Date(box.closeAt).toLocaleString()}
                                        {closePassed && '（已過期，請先在下方修改預購時間再公開）'}
                                    </li>
                                </>
                            ) : (
                                <li>⬜ 預購時間：還沒填（在下面「預購時間」填好才能公開）</li>
                            )}
                        </ul>
                        <button
                            onClick={() => handlePublish(true)}
                            disabled={busy || box.cardCount === 0 || !box.openAt || !box.closeAt || closePassed}
                            className="w-full bg-sky-600 text-white py-2 rounded-lg font-bold text-sm disabled:opacity-40"
                        >
                            🚀 公開給玩家
                        </button>
                    </section>
                ) : (
                    box.status === 'OPEN' &&
                    box.orderCount === 0 && (
                        <div className="flex items-center justify-between gap-2 text-xs text-gray-500 px-1">
                            <span>已公開，還沒有人下單。</span>
                            <button onClick={() => handlePublish(false)} disabled={busy} className="underline">
                                取消公開（回到準備中）
                            </button>
                        </div>
                    )
                )}

                {/* 預購時間（收起時顯示時間摘要；收起 = 放棄沒儲存的修改） */}
                <Fold
                    id="info"
                    title={
                        <span className="flex items-center gap-2">
                            🕒 預購時間
                            <span className={`${badge.className} text-xs font-semibold px-2.5 py-0.5 rounded`}>{badge.label}</span>
                        </span>
                    }
                    summary={box.openAt ? `開放 ${short(box.openAt)}・截止 ${short(box.closeAt)}` : '還沒填'}
                    open={infoOpen}
                    onToggle={() => {
                        if (infoOpen) apply({ box, error: '' })
                        setInfoOpen(!infoOpen)
                    }}
                >
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs text-gray-600">
                        <label className="space-y-1">
                            <span>開放預購{openLocked && '（已有人下單，不能修改）'}</span>
                            <input
                                type="datetime-local"
                                value={openAtInput}
                                onChange={(e) => setOpenAtInput(e.target.value)}
                                disabled={openLocked}
                                className={`${field} disabled:opacity-50`}
                            />
                        </label>
                        <label className="space-y-1">
                            <span>截單{closeLocked && '（已截單，不能修改）'}</span>
                            <div className="flex gap-2">
                                {closeNow ? (
                                    <span className="flex-1 min-w-0 text-sm border rounded-lg px-2 py-1.5 bg-amber-50 border-amber-300 text-amber-800 font-bold">
                                        儲存時設為現在
                                    </span>
                                ) : (
                                    <input
                                        type="datetime-local"
                                        value={closeAtInput}
                                        onChange={(e) => setCloseAtInput(e.target.value)}
                                        disabled={closeLocked}
                                        className={`${field} flex-1 min-w-0 disabled:opacity-50`}
                                    />
                                )}
                                {!closeLocked && (
                                    <button
                                        type="button"
                                        onClick={() => setCloseNow((v) => !v)}
                                        aria-pressed={closeNow}
                                        className="shrink-0 text-xs border border-slate-300 rounded-lg px-2 font-bold text-slate-700 bg-white"
                                    >
                                        {closeNow ? '取消' : '設為現在'}
                                    </button>
                                )}
                            </div>
                        </label>
                    </div>
                    <p className="text-[10px] text-gray-400">
                        截單後到公布配卡前群友不能下單、取消或申請退卡（配卡期間訂單不會變動）。
                        {hasOrders && !closeLocked && '有人下單後，截單時間只能延後或設為現在（立即截單），不能改到過去。'}
                        {closeLocked && '截單後不能再改截單時間（單卡預購一盒一次，結束後不再開放）。'}
                    </p>
                    <button
                        onClick={handleSaveTimes}
                        disabled={busy || openLocked && closeLocked}
                        className="w-full bg-slate-800 text-white py-2 rounded-lg font-bold text-xs hover:bg-slate-900 shadow-sm disabled:opacity-50"
                    >
                        💾 儲存預購時間
                    </button>
                </Fold>

                {/* 結束與進階操作：剩卡加購、結束這次預購（平常少用，預設收起） */}
                <Fold
                    title="⚙️ 結束與進階操作"
                    summary={advancedSummary}
                    open={advancedOpen}
                    onToggle={() => setAdvancedOpen(!advancedOpen)}
                >
                {/* 公布配卡後：群內剩卡加購開關（剩卡轉露天時關閉） */}
                {box.status === 'ALLOCATING' && box.allocatedAt && (
                    <div id="leftover" className="scroll-mt-32 space-y-2">
                        <h2 className="font-bold text-sm text-slate-700">🛍️ 群內剩卡加購</h2>
                        <p className="text-xs text-gray-500">
                            剩卡要轉上露天時可以先關閉，避免群內和露天重複賣出同一張卡；之後可以重新開放。管理員代加不受影響。
                        </p>
                        <LeftoverSaleToggle
                            code={code}
                            closedAt={box.leftoverClosedAt}
                            onChange={() => {
                                notifyAdminNavChanged()
                                void reload()
                            }}
                        />
                    </div>
                )}

                {/* 結束這次單卡預購（結束的不再恢復） */}
                <div id="archive" className="scroll-mt-32 space-y-3 pt-3 first:pt-0 border-t first:border-t-0">
                    <h2 className="font-bold text-sm text-slate-700">🏁 結束這次預購</h2>
                    {isArchived ? (
                        <p className="text-xs text-gray-500">單卡預購已結束，資料保留在後台首頁這盒的販售紀錄。</p>
                    ) : (
                        <>
                            <p className="text-xs text-gray-500">
                                群友都結帳、剩卡也轉露天後再結束。結束後群友只能結帳，不能再下單、取消或退卡，大廳也不再顯示；資料全部保留。
                                單卡預購一盒一次，結束後不能再開。
                            </p>
                            {box.pendingReturns > 0 && (
                                <p className="text-xs text-amber-700">還有 {box.pendingReturns} 筆退卡申請待審核，審核完才能結束。</p>
                            )}
                            <button
                                onClick={handleArchive}
                                disabled={busy || box.pendingReturns > 0}
                                className="w-full bg-gray-700 text-white py-2 rounded-lg font-bold text-xs disabled:opacity-40"
                            >
                                🏁 結束這次預購
                            </button>
                        </>
                    )}
                </div>
                </Fold>
                </div>
                )}

                <div className={!pre || tab === 'cards' ? 'space-y-4' : 'hidden'}>
                {/* 型錄 / 基本資料（收起 = 放棄沒儲存的修改） */}
                <fieldset disabled={locked} className="min-w-0">
                <Fold
                    id="catalog"
                    title={itemMode ? '📝 基本資料' : '📝 型錄資料'}
                    summary={itemMode ? box.name : `${box.name}・發售 ${toLocalInput(box.releaseDate).slice(0, 10)}`}
                    open={catalogOpen}
                    onToggle={() => {
                        if (catalogOpen) apply({ box, error: '' })
                        setCatalogOpen(!catalogOpen)
                    }}
                >
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs text-gray-600">
                        <label className={`space-y-1 ${itemMode ? 'sm:col-span-2' : ''}`}>
                            <span>名稱</span>
                            <input value={nameInput} onChange={(e) => setNameInput(e.target.value)} className={field} />
                        </label>
                        {!itemMode && (
                            <>
                                <label className="space-y-1">
                                    <span>發售日</span>
                                    <input type="date" value={releaseInput} onChange={(e) => setReleaseInput(e.target.value)} className={field} />
                                </label>
                                <OfficialUrlField value={officialInput} onChange={setOfficialInput} className={field} />
                            </>
                        )}
                    </div>
                    {!itemMode && <p className="text-[10px] text-gray-400">代號 {box.code} 建立後不能修改。</p>}
                    <button
                        onClick={handleSaveCatalog}
                        disabled={busy}
                        className="w-full bg-slate-800 text-white py-2 rounded-lg font-bold text-xs hover:bg-slate-900 shadow-sm disabled:opacity-50"
                    >
                        {itemMode ? '💾 儲存基本資料' : '💾 儲存型錄資料'}
                    </button>
                </Fold>
                </fieldset>

                {/* 匯入卡表（僅型錄模式）：wiki 網址 / 複製 wiki 文字 / AI 整理 JSON，預覽後匯入 */}
                {!itemMode && (
                    <fieldset disabled={!!cardTask || !!otherBusy} className="min-w-0">
                    <Fold
                        id="import"
                        title="📦 匯入卡表"
                        summary={
                            box.cardCount > 0
                                ? `目前 ${box.cardCount} 張卡；要補匯入或重新讀取時再展開`
                                : '還沒有卡片，請先匯入'
                        }
                        open={importOpen}
                        onToggle={() => !importing && setImportOpen(!importOpen)}
                    >
                        <CardImporter
                            code={code}
                            boxName={box.name}
                            autoWikiUrl={autoWikiUrl}
                            onAutoRead={() => setAutoWikiUrl(null)}
                            onBusyChange={setImporting}
                            onImported={() => {
                                setCardsVersion((v) => v + 1)
                                setImportOpen(false)
                                void reloadMeta()
                            }}
                        />
                    </Fold>
                    </fieldset>
                )}

                {/* 卡片 / 商品管理 */}
                <CardManager
                    key={cardsVersion}
                    code={code}
                    onChanged={reloadMeta}
                    locked={importing || !!otherBusy}
                    onFillingChange={setCardTask}
                    itemMode={itemMode}
                    wikiImport={wikiImport}
                />

                {/* 刪除這個型錄 / 周邊商品冊（平常收起來）：給建錯的用
                    規則：有群友下過單就不能刪（走「預購設定 → 結束」）；其他都可以（含露天上架），導出過露天的多一段警告 */}
                <fieldset id="delete" disabled={locked} className="min-w-0 scroll-mt-32 space-y-2">
                    <button
                        type="button"
                        onClick={() => setDeleteOpen((v) => !v)}
                        aria-expanded={deleteOpen}
                        className="w-full text-center text-xs text-gray-500"
                    >
                        {itemMode ? '建錯周邊了？' : '建錯型錄了？'}
                        <span className="underline">
                            {itemMode ? '刪除這個周邊' : '刪除這個型錄'} {locked ? '（暫停中）' : deleteOpen ? '▴' : '▾'}
                        </span>
                    </button>
                    {deleteOpen && (
                    <div className="bg-white rounded-xl shadow-sm border border-red-200 px-5 py-4 space-y-3">
                    <h2 className="font-bold text-sm text-red-700">{itemMode ? '🗑️ 刪除這個周邊' : '🗑️ 刪除這個型錄'}</h2>
                    {box.orderCount > 0 ? (
                        <p className="text-xs text-gray-500">
                            已有 {box.orderCount} 位群友下過單，不能刪除（保留號碼牌與帳務紀錄）。不再賣了請到「預購設定」結束這次預購。
                        </p>
                    ) : (
                        <>
                            <p className="text-xs text-gray-500">
                                {itemMode
                                    ? `連同 ${box.cardCount} 項商品、圖片與露天上架紀錄一起永久刪除，無法復原。`
                                    : `給建錯的型錄使用：連同 ${box.cardCount} 張卡、卡圖、這盒的販售（沒人下過單的預購、露天上架）一起永久刪除，無法復原。`}
                            </p>
                            {box.rutenExported?.items > 0 && (
                                <p className="text-xs bg-red-50 border border-red-300 text-red-800 rounded-lg px-3 py-2">
                                    ⚠️ 曾導出過 <strong>{box.rutenExported.items} 項・{box.rutenExported.qty} {itemMode ? '件' : '張'}</strong>到露天。
                                    <strong>露天上的商品不會一起下架</strong>，刪掉後這裡就查不到導出紀錄和露天照片，請先到露天處理好再刪。
                                </p>
                            )}
                            <p className="text-xs text-gray-500">
                                {itemMode ? '請輸入型錄名稱' : '請輸入代號'} <strong>{deleteTarget}</strong> 確認。
                            </p>
                            <div className="flex gap-2">
                                <input
                                    value={deleteConfirm}
                                    onChange={(e) => setDeleteConfirm(e.target.value)}
                                    placeholder={deleteTarget}
                                    aria-label={itemMode ? '輸入型錄名稱確認刪除' : '輸入代號確認刪除型錄'}
                                    className="flex-1 min-w-0 text-sm border border-red-200 rounded-lg px-2 py-1.5"
                                />
                                <button
                                    onClick={handleDelete}
                                    disabled={busy || deleteConfirm.trim() !== deleteTarget}
                                    className="shrink-0 bg-red-600 text-white px-4 rounded-lg font-bold text-xs disabled:opacity-40"
                                >
                                    永久刪除
                                </button>
                            </div>
                        </>
                    )}
                    </div>
                    )}
                </fieldset>
                </div>
            </div>
        </main>
    )
}
