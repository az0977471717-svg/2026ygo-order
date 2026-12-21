'use client'

import { useState, useEffect, useCallback } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { ask, notify } from '@/app/_components/dialog'
import { loadMe, logout, type Me } from '@/lib/core/me'
import { isAdmin, isStaff } from '@/lib/core/roles'
import LoginButton from '@/app/login-button'
import AdminHeader from '@/app/admin/_components/admin-header'
import BoxList, { rememberBox, type BoxSummary } from '@/app/admin/_components/box-list'
import { CurrentBox, currentBoxColor } from '@/app/admin/_components/box-bar'
import BoxProgress, { buildProgress } from '@/app/admin/_components/box-progress'
import { getPlayerAccess } from '@/lib/box/box-status'
import { activeStock, canStartPreorder, leftoverRutenMissing, endedSales, exportSummary, preorderOf, saleChip, saleTitle, sortedActive, type SaleSummary } from '@/lib/box/box-sales'
import { categoryLabel, isItemMode } from '@/lib/box/category'

// 後台首頁（卡盒）：以卡盒（型錄）為中心，一盒可以同時有單卡預購與一次露天上架（規則見 lib/box/box-sales）
// - 上方「目前卡盒 ＋ 切換」：按切換在原地展開卡盒清單（box-list：最近用過、有在賣 / 沒在賣 / 全部型錄、搜尋、加入型錄），
//   選了就收起來、網址記成 /admin?box=代號；第一次進來沒選卡盒時清單直接展開
// - 選了卡盒：卡盒資料（卡表、卡盒設定）→ 進行中的販售（單卡預購：群友看到什麼、流程進度、功能按鈕；
//   每次露天上架：張數、露天導出、結束）→「＋ 賣這盒」→ 已結束的販售紀錄
// - 都沒在賣時直接放兩個大按鈕：單卡預購（一盒一次）、上架露天
// - 這頁只載入總覽與單卡預購的統計數字

type Overview = {
    auditExpiring: number
    boxes: BoxSummary[]
}
type Stats = {
    cardCount: number
    orderedSkuCount: number
    demandQty: number
    userCount: number
    pricesLockedAt: string | null
    unpricedOrderedSkuCount: number
    rutenExportedCount: number
}

async function loadOverview(): Promise<Overview | null> {
    try {
        const res = await fetch('/api/admin/overview')
        const data = await res.json()
        return data.success
            ? {
                  auditExpiring: data.auditExpiring ?? 0,
                  boxes: data.boxes,
              }
            : null
    } catch (e) {
        console.error(e)
        return null
    }
}

async function loadStats(code: string): Promise<Stats | null> {
    try {
        const res = await fetch(`/api/admin/boxes/${encodeURIComponent(code)}/stats`)
        const data = await res.json()
        return data.success ? data.stats : null
    } catch (e) {
        console.error(e)
        return null
    }
}

function CountBadge({ n }: { n: number }) {
    if (n <= 0) return null
    return (
        <span className="absolute -top-2 -right-2 min-w-5 h-5 px-1 rounded-full bg-red-600 text-white text-[11px] font-bold flex items-center justify-center shadow">
            {n}
        </span>
    )
}

export default function AdminPage() {
    const [me, setMe] = useState<Me | null>(null)
    const [loading, setLoading] = useState(true)
    const [overview, setOverview] = useState<Overview | null>(null)
    const [selectedCode, setSelectedCode] = useState('')
    // 切換卡盒：在原地展開卡盒清單（蓋掉下面這盒的內容）
    const [picking, setPicking] = useState(false)
    // 統計連同卡盒代號一起存，代號不同就代表還在載入新卡盒
    const [statsState, setStatsState] = useState<{ code: string; data: Stats | null } | null>(null)
    // 結束露天上架進行中的販售 id（避免連點送出兩次）
    const [endingSaleId, setEndingSaleId] = useState<number | null>(null)

    // 先確認是管理員或助手，再載入總覽；網址帶 ?box= 時（從子頁面返回）選回原本的卡盒
    useEffect(() => {
        const init = async () => {
            const user = await loadMe()
            setMe(user)
            if (isStaff(user)) {
                const ov = await loadOverview()
                setOverview(ov)
                const wanted = new URLSearchParams(window.location.search).get('box')
                const found = wanted && ov?.boxes.some((b) => b.code === wanted)
                if (found) setSelectedCode(wanted)
                // 沒選卡盒（第一次進來）：卡盒清單直接展開
                else setPicking(true)
            }
            setLoading(false)
        }
        init()
    }, [])

    // 頁首「📋 清單」點了直接展開清單
    useEffect(() => {
        const openList = () => {
            setPicking(true)
            window.history.replaceState(null, '', '/admin')
            window.scrollTo(0, 0)
        }
        window.addEventListener('admin-open-list', openList)
        return () => window.removeEventListener('admin-open-list', openList)
    }, [])

    // 單卡預購的統計（沒有單卡預購的卡盒不用載入）
    const hasPreorder = !!overview?.boxes.find((b) => b.code === selectedCode)?.sales.some((s) => s.kind === 'PREORDER')
    useEffect(() => {
        if (!selectedCode) return
        window.history.replaceState(null, '', `/admin?box=${encodeURIComponent(selectedCode)}`)
        if (!hasPreorder) return
        let ignore = false
        loadStats(selectedCode).then((data) => {
            if (!ignore) setStatsState({ code: selectedCode, data })
        })
        return () => {
            ignore = true
        }
    }, [selectedCode, hasPreorder])

    const reload = useCallback(async () => setOverview(await loadOverview()), [])
    const select = (code: string) => {
        rememberBox(code)
        setSelectedCode(code)
        setPicking(false)
        window.scrollTo(0, 0)
    }

    if (loading) return <div className="p-8 text-center text-gray-500">載入管理後台中...</div>

    if (!isStaff(me)) {
        return (
            <div className="p-8 text-center space-y-4">
                <p className="text-gray-600">{me ? '您沒有後台權限。' : '請先登入管理員或助手帳號。'}</p>
                <div className="flex justify-center gap-3 text-sm">
                    {me ? (
                        <button onClick={logout} className="underline text-gray-500">登出</button>
                    ) : (
                        <LoginButton className="bg-[#06C755] text-white px-4 py-2 rounded-lg font-bold" />
                    )}
                    {/* 整頁載入：不沿用瀏覽器裡較舊的大廳（刻意不用 Link） */}
                    {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
                    <a href="/" className="underline text-emerald-600 py-2">回到大廳</a>
                </div>
            </div>
        )
    }

    const boxes = overview?.boxes ?? []
    const box = boxes.find((b) => b.code === selectedCode)
    const enc = encodeURIComponent(selectedCode)
    const stats = statsState?.code === selectedCode ? statsState.data : null
    // 助手：看不到卡盒設定、加入型錄、賣這盒、結束（只有管理員能做，見 lib/core/roles.ts）
    const admin = isAdmin(me)
    const active = box ? sortedActive(box) : []
    const ended = box ? endedSales(box) : []

    // 結束一次露天上架（單卡預購的結束在卡盒設定，要先確認群友都結帳）
    const endStock = async (s: SaleSummary) => {
        if (endingSaleId !== null) return
        const qtyWord = isItemMode(box) ? '數量' : '張數'
        if (!(await ask(`結束這次露天上架（${new Date(s.createdAt).toLocaleDateString()} 開始）？\n\n結束後只能查看，不能再導出或改${qtyWord}。露天上的商品請自己下架。`, { danger: true, confirmText: '結束' })))
            return
        setEndingSaleId(s.id)
        try {
            const data = await fetch(`/api/admin/boxes/${enc}/archive?sale=${s.id}`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ archive: true }),
            })
                .then((r) => r.json())
                .catch(() => ({ success: false, error: '請確認網路狀態' }))
            if (!data.success) {
                await notify(data.error, { title: '結束失敗' })
                return
            }
            await reload()
        } finally {
            setEndingSaleId(null)
        }
    }

    const addCatalog = admin && (
        <div className="flex flex-wrap justify-center gap-2">
            <Link href="/admin/boxes/new?mode=catalog" className="inline-block text-sm bg-emerald-600 text-white px-4 py-2.5 rounded-lg font-bold hover:bg-emerald-700">
                🃏 ＋ 新增卡盒型錄
            </Link>
            <Link href="/admin/boxes/new?mode=item" className="inline-block text-sm bg-slate-800 text-white px-4 py-2.5 rounded-lg font-bold hover:bg-slate-900">
                📦 ＋ 新增周邊型錄
            </Link>
        </div>
    )

    return (
        <main className="min-h-screen bg-gray-100 pb-12 text-gray-800">
            {/* 會員管理、財務、系統、說明、← 前台在頁首導覽那一排（admin-nav） */}
            <AdminHeader
                title="⚙️ 管理後台"
                subtitle="選卡盒或周邊商品，看它在賣什麼、下一步做什麼"
                // 回前台整頁載入：管理員剛公開 / 修改卡盒後回前台，一定看到最新的大廳（不沿用瀏覽器裡的舊頁面）
                backHref="/"
                backLabel="前台"
                backFullReload
            />

            <div className="max-w-2xl mx-auto p-4 space-y-4">
                {/* 操作紀錄一個月內會被定期清除：提醒需要的話先下載 */}
                {admin && (overview?.auditExpiring ?? 0) > 0 && (
                    <Link
                        href="/admin/logs"
                        className="flex items-center justify-between gap-2 bg-slate-50 border border-slate-300 text-slate-700 text-sm px-3 py-2 rounded-lg"
                    >
                        <span>
                            📜 有 <strong>{overview?.auditExpiring}</strong> 筆操作紀錄一個月內會超過保留期限被清除，需要的話先下載
                        </span>
                        <span className="shrink-0 text-xs font-bold">前往下載 →</span>
                    </Link>
                )}

                {overview === null ? (
                    <div className="bg-red-50 p-6 rounded-xl shadow-sm border border-red-200 text-center space-y-3">
                        <p className="text-sm text-red-700 font-bold">後台資料載入失敗，請確認網路狀態後重試。</p>
                        <button
                            type="button"
                            onClick={() => void reload()}
                            className="text-sm bg-white border border-red-300 text-red-700 px-5 py-2 rounded-lg font-bold"
                        >
                            重新載入
                        </button>
                    </div>
                ) : boxes.length === 0 ? (
                    <div className="bg-white p-6 rounded-xl shadow-sm border border-slate-200 text-center space-y-3">
                        <p className="text-sm text-gray-500">目前還沒有卡盒型錄或周邊。先新增卡盒型錄或周邊開始上架。</p>
                        {addCatalog}
                    </div>
                ) : (
                    <>
                        {/* 目前卡盒 / 周邊 ＋ 左側「← 清單」與右側切換：選中某個項目時能單手直接回清單 */}
                        {box && (
                            <div className="flex items-stretch gap-2">
                                {!picking && (
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setPicking(true)
                                            window.history.replaceState(null, '', '/admin')
                                            window.scrollTo(0, 0)
                                        }}
                                        aria-label="回清單"
                                        className="shrink-0 flex flex-col items-center justify-center gap-0.5 px-3 rounded-xl bg-slate-800 text-white hover:bg-slate-700 font-bold text-xs shadow-sm"
                                    >
                                        <span aria-hidden className="text-base leading-none">
                                            ←
                                        </span>
                                        <span>清單</span>
                                    </button>
                                )}
                                <button
                                    type="button"
                                    onClick={() => setPicking((p) => !p)}
                                    aria-expanded={picking}
                                    className={`flex-1 min-w-0 flex items-center gap-3 text-left rounded-xl px-3 py-2 ${currentBoxColor(box)}`}
                                >
                                    <CurrentBox code={box.code} box={box} />
                                    <span className="shrink-0 text-xs font-bold bg-white/70 rounded px-2 py-1">
                                        切換 <span className={`inline-block transition-transform ${picking ? 'rotate-180' : ''}`}>▼</span>
                                    </span>
                                </button>
                            </div>
                        )}

                        {picking || !box ? (
                            <div className="bg-white p-3 rounded-xl shadow-sm border border-slate-200 space-y-2">
                                {/* 沒選卡盒（第一次進來）：大字問句＋說明選了會怎樣；切換時精簡成一行 */}
                                {box ? (
                                    <p className="text-sm font-bold text-slate-700">切換卡盒 / 周邊</p>
                                ) : (
                                    <div className="space-y-1">
                                        <h2 className="text-xl font-black text-slate-800">要處理什麼？</h2>
                                        <p className="text-xs text-gray-600 leading-relaxed">
                                            管理遊戲王卡盒型錄與周邊（第一層卡套、卡盒、備牌盒等）。點一下即可看販售狀態或上架。
                                        </p>
                                    </div>
                                )}
                                <BoxList boxes={boxes} value={selectedCode} onSelect={select} canAdd={admin} listClassName="max-h-[60vh]" />
                            </div>
                        ) : (
                            <>
                                {/* 卡盒 / 周邊主檔資料 */}
                                <section className="bg-white p-4 rounded-xl shadow-sm border border-slate-200 flex items-center gap-3">
                                    <div className="flex-1 min-w-0 text-xs text-gray-600 space-y-0.5">
                                        {isItemMode(box) ? (
                                            <>
                                                <p>
                                                    周邊
                                                    {(stats?.cardCount ?? box.cardCount) !== undefined && `・共 ${stats?.cardCount ?? box.cardCount} 項商品`}
                                                </p>
                                                {(stats?.cardCount ?? box.cardCount) === 0 && (
                                                    <p className="font-bold text-amber-700">⚠️ 尚未新增商品</p>
                                                )}
                                            </>
                                        ) : (
                                            <>
                                                <p>
                                                    發售日 {new Date(box.releaseDate).toLocaleDateString()}
                                                    {box.category !== 'YGO' && `・${categoryLabel(box.category)}`}
                                                    {(stats?.cardCount ?? box.cardCount) !== undefined && `・卡表 ${stats?.cardCount ?? box.cardCount} 張卡`}
                                                </p>
                                                {(stats?.cardCount ?? box.cardCount) === 0 && (
                                                    <p className="font-bold text-amber-700">⚠️ 尚未匯入卡表</p>
                                                )}
                                            </>
                                        )}
                                    </div>
                                    {admin && (
                                        <Link href={`/admin/settings/${enc}#cards`} className="shrink-0 text-xs font-bold border rounded-lg px-3 py-2 hover:bg-slate-50">
                                            {isItemMode(box) ? '📦 商品清單' : '🃏 型錄與卡表'}
                                        </Link>
                                    )}
                                </section>

                                {/* 進行中的販售 */}
                                {active.map((s) =>
                                    s.kind === 'PREORDER' ? (
                                        <PreorderCard key={s.id} box={box} stats={stats} admin={admin} />
                                    ) : (
                                        <StockCard
                                            key={s.id}
                                            code={box.code}
                                            sale={s}
                                            itemMode={isItemMode(box)}
                                            admin={admin}
                                            ending={endingSaleId === s.id}
                                            onEnd={() => endStock(s)}
                                        />
                                    )
                                )}

                                {/* 賣這盒 / 上架：沒在賣時大按鈕；有在賣時收成一列 */}
                                {admin && (
                                    <SellButtons
                                        code={box.code}
                                        itemMode={isItemMode(box)}
                                        canPreorder={canStartPreorder(box)}
                                        canStock={!activeStock(box)}
                                        big={active.length === 0}
                                    />
                                )}
                                {!admin && active.length === 0 && (
                                    <p className="text-sm text-gray-500 text-center py-4">{isItemMode(box) ? '這個周邊目前沒在賣。' : '這盒目前沒在賣。'}</p>
                                )}

                                {/* 已結束的販售 */}
                                {ended.length > 0 && (
                                    <section className="bg-white rounded-xl shadow-sm border border-slate-200">
                                        <h2 className="px-4 pt-3 pb-1 text-xs font-bold text-slate-500">販售紀錄（已結束）</h2>
                                        <ul className="divide-y">
                                            {ended.map((s) => (
                                                <li key={s.id}>
                                                    <Link
                                                        href={s.kind === 'STOCK' ? `/admin/ruten/${enc}?sale=${s.id}` : `/admin/orders/${enc}`}
                                                        className="flex flex-wrap items-center gap-x-2 gap-y-0.5 px-4 py-2.5 text-sm hover:bg-slate-50"
                                                    >
                                                        <span className="font-bold">{saleTitle(s)}</span>
                                                        <span className="text-xs text-gray-500">
                                                            {s.kind === 'STOCK'
                                                                ? `${new Date(s.createdAt).toLocaleDateString()} 開始`
                                                                : s.openAt && s.closeAt
                                                                  ? `${new Date(s.openAt).toLocaleDateString()} ～ ${new Date(s.closeAt).toLocaleDateString()}`
                                                                  : ''}
                                                        </span>
                                                        {/* 導出露天的狀況：單卡預購是剩卡導出 */}
                                                        <span className={`ml-auto text-xs ${s.exportedItems > 0 ? 'text-slate-700 font-bold' : 'text-gray-400'}`}>
                                                            {s.kind === 'STOCK'
                                                                ? exportSummary(s, isItemMode(box) ? '件' : '張')
                                                                : s.exportedItems > 0
                                                                  ? `庫存${exportSummary(s)}`
                                                                  : '庫存沒導出'}
                                                        </span>
                                                        <span className="text-xs text-gray-400">查看 →</span>
                                                    </Link>
                                                </li>
                                            ))}
                                        </ul>
                                    </section>
                                )}
                            </>
                        )}
                    </>
                )}
            </div>
        </main>
    )
}

// 單卡預購的卡片：群友看到什麼、時間與訂購統計、流程進度、功能按鈕（依流程順序；退卡申請隨時處理，放最後）
// 剩卡轉露天照流程上鎖：公布配卡、定版都做完才能按（lib/box/box-sales leftoverRutenMissing）；鎖住時點了說明還差哪幾步
// 目前這一步（流程進度的「下一步」）的功能按鈕加藍框
function PreorderCard({ box, stats, admin }: { box: BoxSummary; stats: Stats | null; admin: boolean }) {
    const router = useRouter()
    const enc = encodeURIComponent(box.code)
    const access = getPlayerAccess(box)
    const sale = preorderOf(box)!
    const missing = leftoverRutenMissing(sale)
    const nextHref = stats ? buildProgress(box, stats).next.href.split('#')[0] : null
    const explainLocked = async () => {
        const first = missing[0]
        const target = first === 'allocate' ? { href: `/admin/opening/${enc}`, label: '去開盒配卡' } : { href: `/admin/bills/${enc}`, label: '去定價定版' }
        const mark = (done: boolean) => (done ? '✅' : '⬜')
        const stockHint = admin ? '\n\n手上有現貨想先上露天、不等預購流程？用這盒下方的「＋ 賣這盒 → 上架露天」。' : ''
        const ok = await ask(
            '庫存是「配完群友、價格定好」之後剩下的卡，所以要照順序：\n' +
                `${mark(sale.status !== 'DRAFT')} 1 公開預購\n` +
                `${mark(!!sale.closeAt && new Date(sale.closeAt) <= new Date())} 2 截單\n` +
                `${mark(!missing.includes('allocate'))} 3 開盒配卡、公布配卡\n` +
                `${mark(!missing.includes('lock'))} 4 定價、定版價格\n` +
                `🔒 5 庫存轉露天${stockHint}`,
            { title: '庫存轉露天要等前面做完', confirmText: target.label, cancelText: '知道了' }
        )
        if (ok) router.push(target.href)
    }
    const chip = saleChip(preorderOf(box)!)
    const actions = [
        {
            href: `/admin/orders/${enc}`,
            icon: '📋',
            // 公布配卡後同一頁就是分卡清單
            label: box.allocatedAt ? '分卡清單' : '訂購明細',
            hint: box.allocatedAt ? '依會員・號碼牌分卡' : '依會員・號碼牌查看',
        },
        { href: `/admin/opening/${enc}`, icon: '🎴', label: '開盒配卡', hint: box.allocatedAt ? '已公布配卡' : '填開出張數・公布' },
        { href: `/admin/bills/${enc}`, icon: '💰', label: '定價與費用', hint: '單價・玩家費用' },
        {
            href: `/admin/ruten/${enc}`,
            icon: '🛒',
            label: '庫存轉露天',
            hint: missing.length === 0 ? '導出庫存 CSV' : '第 5 步：配卡、定版後',
            locked: missing.length > 0,
        },
        {
            href: `/admin/returns/${enc}`,
            icon: '↩️',
            label: '退卡申請',
            hint: box.pendingReturns > 0 ? `${box.pendingReturns} 筆待審核` : '目前沒有申請・可代為退卡',
            alert: box.pendingReturns,
        },
    ]
    return (
        <section className="bg-white p-4 rounded-xl shadow-sm border border-slate-200 space-y-3">
            <div className="flex items-center gap-2">
                <h2 className="font-black text-slate-800">📣 單卡預購</h2>
                <span className={`${chip.className} text-xs font-bold px-1.5 py-0.5 rounded`}>{chip.label}</span>
            </div>
            {/* 群友現在看到什麼：看不看得到、能不能下單 */}
            <p className="flex items-center gap-1.5 text-sm font-bold bg-slate-50 rounded px-2 py-1">
                <span aria-hidden>{access.icon}</span>
                <span>{access.text}</span>
            </p>
            <p className="flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-gray-600">
                {box.openAt && box.closeAt && (
                    <>
                        <span>開放 {new Date(box.openAt).toLocaleString()}</span>
                        <span>截單 {new Date(box.closeAt).toLocaleString()}</span>
                    </>
                )}
                {stats && (
                    <span>
                        訂購 <strong>{stats.demandQty}</strong> 張・<strong>{stats.userCount}</strong> 人・{stats.orderedSkuCount} 個品項
                    </span>
                )}
            </p>
            {stats && <BoxProgress box={box} stats={stats} admin={admin} />}
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                {actions.map((a) =>
                    'locked' in a && a.locked ? (
                        <button
                            key={a.href}
                            type="button"
                            onClick={explainLocked}
                            className="relative rounded-xl p-3 border border-gray-200 bg-gray-100 text-center space-y-0.5 text-gray-400"
                        >
                            <div className="text-2xl opacity-50">{a.icon}</div>
                            <div className="text-sm font-bold">{a.label} 🔒</div>
                            <div className="text-[10px]">{a.hint}</div>
                        </button>
                    ) : (
                        <Link
                            key={a.href}
                            href={a.href}
                            className={`relative rounded-xl p-3 shadow-sm border text-center space-y-0.5 hover:shadow ${
                                a.alert ? 'bg-amber-50 border-amber-300' : a.href === nextHref ? 'bg-white border-blue-600 ring-1 ring-blue-600' : 'bg-white border-slate-200'
                            }`}
                        >
                            <CountBadge n={'alert' in a ? (a.alert ?? 0) : 0} />
                            <div className="text-2xl">{a.icon}</div>
                            <div className="text-sm font-bold text-slate-800">{a.label}</div>
                            <div className={`text-[10px] ${'alert' in a && a.alert ? 'text-amber-700 font-bold' : 'text-gray-400'}`}>{a.hint}</div>
                        </Link>
                    )
                )}
            </div>
        </section>
    )
}

// 一次露天上架的卡片：手上張數、露天導出（改價格、張數）、結束
function StockCard({
    code,
    sale,
    itemMode,
    admin,
    ending,
    onEnd,
}: {
    code: string
    sale: SaleSummary
    itemMode: boolean
    admin: boolean
    ending: boolean
    onEnd: () => void
}) {
    const href = `/admin/ruten/${encodeURIComponent(code)}?sale=${sale.id}`
    const unit = itemMode ? '件' : '張'
    return (
        <section className="bg-white p-4 rounded-xl shadow-sm border border-slate-200 space-y-3">
            <div className="flex items-center gap-2">
                <h2 className="font-black text-slate-800">🛒 露天上架</h2>
                <span className="bg-sky-100 text-sky-800 text-xs font-bold px-1.5 py-0.5 rounded">上架中</span>
                <span className="ml-auto text-xs text-gray-500">{new Date(sale.createdAt).toLocaleDateString()} 開始</span>
            </div>
            <p className="text-sm">
                手上 <strong>{sale.totalQty}</strong> {unit}
                <span className="text-xs text-gray-500">（露天賣掉的到露天導出頁扣掉）</span>
            </p>
            <p className={`text-xs ${sale.exportedItems > 0 ? 'text-slate-700' : 'text-amber-700 font-bold'}`}>
                {sale.exportedItems > 0 ? `已導出 ${sale.exportedItems} / ${sale.stockItems} 項・${sale.exportedQty} ${unit}` : '還沒導出'}
            </p>
            <div className="flex flex-wrap gap-2">
                <Link href={href} className="flex-1 text-center bg-orange-600 text-white text-sm font-bold px-4 py-2.5 rounded-lg hover:bg-orange-700">
                    {itemMode ? '露天導出・改數量' : '露天導出・改張數'}
                </Link>
                {admin && (
                    <button
                        type="button"
                        onClick={onEnd}
                        disabled={ending}
                        className="text-sm border rounded-lg px-4 py-2.5 text-gray-600 hover:bg-slate-50 disabled:opacity-40"
                    >
                        {ending ? '結束中...' : '結束'}
                    </button>
                )}
            </div>
        </section>
    )
}

// ＋ 賣這盒：卡盒可開單卡預購（一盒一次）或上架露天；周邊商品只提供上架露天（同時只能一次，結束後可再開）
function SellButtons({
    code,
    itemMode,
    canPreorder,
    canStock,
    big,
}: {
    code: string
    itemMode: boolean
    canPreorder: boolean
    canStock: boolean
    big: boolean
}) {
    const enc = encodeURIComponent(code)
    const stockOption = {
        href: canStock ? `/admin/sell/${enc}?kind=stock` : null,
        icon: '🛒',
        label: '上架露天',
        hint: canStock
            ? itemMode
                ? '填手上數量，導出露天批量上架（同時只能一次）'
                : '填手上張數，導出露天批量上架（同時只能一次）'
            : itemMode
              ? '露天上架進行中（補貨在那次加數量）'
              : '露天上架進行中（補貨在那次加張數）',
        off: '露天上架進行中',
    }
    const options = itemMode
        ? [stockOption]
        : [
              {
                  href: canPreorder ? `/admin/sell/${enc}?kind=preorder` : null,
                  icon: '📣',
                  label: '單卡預購',
                  hint: canPreorder ? '開給群友訂單卡，開盒後配卡（一盒一次，發售前開）' : '已開過單卡預購（一盒一次）',
                  off: '已開過單卡預購',
              },
              stockOption,
          ]
    // 周邊進行中時只剩「上架露天進行中」，不需再多畫一塊停用卡片
    if (itemMode && !big && !canStock) return null
    return (
        <section className={big ? 'space-y-2' : 'bg-white/60 rounded-xl border border-dashed border-slate-300 p-3 space-y-2'}>
            <h2 className="text-xs font-bold text-slate-500">
                {big ? (itemMode ? '目前沒在賣，要上架露天嗎？' : '這盒目前沒在賣，要怎麼賣？') : itemMode ? '＋ 開始販售' : '＋ 賣這盒'}
            </h2>
            <div className={`grid gap-2 ${options.length === 1 ? 'grid-cols-1' : big ? 'sm:grid-cols-2' : 'grid-cols-2'}`}>
                {options.map((o) =>
                    o.href ? (
                        <Link
                            key={o.label}
                            href={o.href}
                            className={`block rounded-xl border bg-white hover:ring-2 hover:ring-emerald-500 ${big ? 'p-4 space-y-1' : 'p-2.5 text-center'}`}
                        >
                            <span className={`block font-bold ${big ? 'text-base' : 'text-sm'}`}>
                                {o.icon} {o.label}
                            </span>
                            {big && <span className="block text-xs text-gray-500">{o.hint}</span>}
                        </Link>
                    ) : (
                        <span
                            key={o.label}
                            title={o.hint}
                            className={`block rounded-xl border bg-gray-50 text-gray-400 ${big ? 'p-4 space-y-1' : 'p-2.5 text-center'}`}
                        >
                            <span className={`block font-bold ${big ? 'text-base' : 'text-sm'}`}>
                                {o.icon} {big ? o.label : o.off}
                            </span>
                            {big && <span className="block text-xs">{o.hint}</span>}
                        </span>
                    )
                )}
            </div>
            {!itemMode && <p className="text-[11px] text-gray-400">整盒預購排在之後的版本。</p>}
        </section>
    )
}
