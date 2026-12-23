'use client'

import { useState, useEffect, useCallback } from 'react'
import Link from 'next/link'
import { loadMe, logout, type Me } from '@/lib/core/me'
import { isAdmin, isStaff } from '@/lib/core/roles'
import LoginButton from '@/app/login-button'
import AdminHeader from '@/app/admin/_components/admin-header'
import BoxList, { rememberBox, type BoxSummary } from '@/app/admin/_components/box-list'
import { CurrentBox, currentBoxColor } from '@/app/admin/_components/box-bar'
import BoxProgress, { buildProgress } from '@/app/admin/_components/box-progress'
import { getPlayerAccess } from '@/lib/box/box-status'
import { EMPTY_STOCK, canStartBoxPreorder, canStartPreorder, endedSales, exportSummary, preorderOf, saleChip, saleTitle, sortedActive, type BoxStock, type SaleSummary } from '@/lib/box/box-sales'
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

                                {/* 進行中的單卡預購（舊的上架露天搬移時都會結束，改在下面的露天・庫存） */}
                                {active
                                    .filter((s) => s.kind === 'PREORDER')
                                    .map((s) => (
                                        <PreorderCard key={s.id} box={box} stats={stats} admin={admin} />
                                    ))}

                                {/* 進行中的整盒預購：喊單、叫貨、到貨配盒、收款都在整盒預購管理頁 */}
                                {active
                                    .filter((s) => s.kind === 'BOX_PREORDER')
                                    .map((s) => {
                                        const chip = saleChip(s)
                                        return (
                                            <Link
                                                key={s.id}
                                                href={`/admin/box-preorder/${enc}`}
                                                className="flex items-center justify-between gap-2 bg-white px-4 py-3 rounded-xl shadow-sm border border-slate-200 hover:shadow text-sm"
                                            >
                                                <span className="flex items-center gap-2">
                                                    <span className="font-bold text-slate-800">📦 整盒預購</span>
                                                    <span className={`${chip.className} text-xs font-bold px-1.5 py-0.5 rounded`}>{chip.label}</span>
                                                </span>
                                                <span className="text-xs text-gray-400">喊單・叫貨・到貨配盒・收款 →</span>
                                            </Link>
                                        )
                                    })}

                                {/* 庫存：一盒一份庫存，群內現貨（公布、停止、現貨價）與露天（導出、露天賣出、補手上現貨）都在這頁 */}
                                <InventoryCard code={box.code} stock={box.stock ?? EMPTY_STOCK} itemMode={isItemMode(box)} shop={active.find((s) => s.kind === 'SHOP') ?? null} />
                                {/* 群內現貨訂單：代加、交卡、收款、代為退卡 */}
                                {active.some((s) => s.kind === 'SHOP') && (
                                    <Link
                                        href={`/admin/shop-orders/${enc}`}
                                        className="flex items-center justify-between bg-white px-4 py-3 rounded-xl shadow-sm border border-slate-200 hover:shadow text-sm"
                                    >
                                        <span className="font-bold text-slate-800">📋 群內現貨訂單</span>
                                        <span className="text-xs text-gray-400">代加・交卡・收款・代為退卡 →</span>
                                    </Link>
                                )}

                                {/* 賣這盒（單卡預購，一盒一次）：沒在賣時大按鈕；周邊商品沒有單卡預購，直接在露天・庫存補現貨 */}
                                {admin && (canStartPreorder(box) || canStartBoxPreorder(box)) && (
                                    <SellButtons code={box.code} big={!active.some((s) => s.kind === 'PREORDER' || s.kind === 'BOX_PREORDER')} preorder={canStartPreorder(box)} boxPreorder={canStartBoxPreorder(box)} />
                                )}

                                {/* 已結束的販售 */}
                                {ended.length > 0 && (
                                    <section className="bg-white rounded-xl shadow-sm border border-slate-200">
                                        <h2 className="px-4 pt-3 pb-1 text-xs font-bold text-slate-500">販售紀錄（已結束）</h2>
                                        <ul className="divide-y">
                                            {ended.map((s) => (
                                                <li key={s.id}>
                                                    <Link
                                                        href={s.kind === 'STOCK' ? `/admin/ruten/${enc}?sale=${s.id}` : s.kind === 'BOX_PREORDER' ? `/admin/box-preorder/${enc}` : `/admin/orders/${enc}`}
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
                                                            {s.kind === 'STOCK' ? exportSummary(s, isItemMode(box) ? '件' : '張') : ''}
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
// 露天・庫存在卡片下面另一列（預購剩卡要公布配卡、定版後才能撥，露天頁會標出來）
// 目前這一步（流程進度的「下一步」）的功能按鈕加藍框
function PreorderCard({ box, stats, admin }: { box: BoxSummary; stats: Stats | null; admin: boolean }) {
    const enc = encodeURIComponent(box.code)
    const access = getPlayerAccess(box)
    const nextHref = stats ? buildProgress(box, stats).next.href.split('#')[0] : null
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
                {actions.map((a) => (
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
                ))}
            </div>
        </section>
    )
}

// 庫存的一列：群內現貨狀態，加上目前剩餘、露天已賣（共用池，另外查 inventory-summary）；有要去露天調整數量的品項就提醒
// 點進庫存頁（群內現貨、導出露天、露天賣出、補手上現貨）
type InventorySummary = { available: number; sold: number; shop: number; listed: number; adjustItems: number }
function InventoryCard({ code, stock, itemMode, shop }: { code: string; stock: BoxStock; itemMode: boolean; shop: SaleSummary | null }) {
    const unit = itemMode ? '件' : '張'
    const [summary, setSummary] = useState<{ code: string; data: InventorySummary } | null>(null)
    useEffect(() => {
        let ignore = false
        fetch(`/api/admin/boxes/${encodeURIComponent(code)}/inventory-summary`)
            .then((r) => r.json())
            .then((d) => !ignore && d.success && setSummary({ code, data: d.summary }))
            .catch(() => {})
        return () => {
            ignore = true
        }
    }, [code])
    const sum = summary?.code === code ? summary.data : null
    const empty = sum ? sum.available === 0 && sum.sold === 0 && sum.shop === 0 && sum.listed === 0 : stock.ruten === 0 && stock.sold === 0 && stock.onHand === 0
    return (
        <Link
            href={`/admin/ruten/${encodeURIComponent(code)}`}
            className="flex items-center gap-3 bg-white p-4 rounded-xl shadow-sm border border-slate-200 hover:shadow"
        >
            <span className="text-2xl" aria-hidden>
                🛒
            </span>
            <span className="flex-1 min-w-0">
                <span className="flex flex-wrap items-center gap-1.5 font-black text-slate-800">
                    庫存
                    {shop && (() => {
                        const chip = saleChip(shop)
                        return <span className={`text-[11px] font-bold rounded-full px-2 py-0.5 ${chip.className}`}>{chip.label}</span>
                    })()}
                </span>
                <span className="block text-xs text-gray-600">
                    {empty ? (
                        itemMode ? '還沒有庫存。手上有貨的話，進來補貨、導出露天。' : '還沒有庫存。開盒配完的剩卡、另外補貨的卡都在這裡上露天。'
                    ) : (
                        <>
                            庫存 <strong>{sum ? sum.available : '…'}</strong> {unit}・露天已賣 <strong>{stock.sold}</strong> {unit}
                            {sum && sum.shop > 0 && (
                                <>
                                    ・群內已賣 <strong>{sum.shop}</strong> {unit}
                                </>
                            )}
                            {stock.listedItems > 0 && <span className="text-gray-400">（{stock.listedItems} 項掛在露天）</span>}
                            {sum && sum.adjustItems > 0 && <span className="block text-amber-700 font-bold">⚠️ {sum.adjustItems} 項露天要調整數量</span>}
                        </>
                    )}
                </span>
            </span>
            <span className="text-xs text-gray-400 shrink-0">進入 →</span>
        </Link>
    )
}

// ＋ 賣這盒：單卡預購（一盒一次，發售前開）；露天與手上現貨都在「露天・庫存」，不用另外開
function SellButtons({ code, big, preorder, boxPreorder }: { code: string; big: boolean; preorder: boolean; boxPreorder: boolean }) {
    const enc = encodeURIComponent(code)
    const href = `/admin/sell/${enc}?kind=preorder`
    return (
        <section className={big ? 'space-y-2' : 'bg-white/60 rounded-xl border border-dashed border-slate-300 p-3 space-y-2'}>
            <h2 className="text-xs font-bold text-slate-500">{big ? '要開給群友預購嗎？' : '＋ 賣這盒'}</h2>
            <div className={big ? 'space-y-2' : 'grid grid-cols-2 gap-2'}>
                {preorder && (
                    <Link href={href} className={`block rounded-xl border bg-white hover:ring-2 hover:ring-emerald-500 ${big ? 'p-4 space-y-1' : 'p-2.5 text-center'}`}>
                        <span className={`block font-bold ${big ? 'text-base' : 'text-sm'}`}>📣 單卡預購</span>
                        {big && <span className="block text-xs text-gray-500">開給群友訂單卡，開盒後配卡（一盒一次，發售前開）</span>}
                    </Link>
                )}
                {boxPreorder && (
                    <Link href={`/admin/box-preorder/${enc}`} className={`block rounded-xl border bg-white hover:ring-2 hover:ring-amber-500 ${big ? 'p-4 space-y-1' : 'p-2.5 text-center'}`}>
                        <span className={`block font-bold ${big ? 'text-base' : 'text-sm'}`}>📦 整盒預購</span>
                        {big && <span className="block text-xs text-gray-500">開給群友喊整盒，湊盒越多越便宜（一盒一次，不需要卡表）</span>}
                    </Link>
                )}
            </div>
        </section>
    )
}
