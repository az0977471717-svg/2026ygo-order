'use client'

import { useState, useEffect } from 'react'
import Link from 'next/link'
import { loadMe, logout, type Me } from '@/lib/core/me'
import { isAdmin, isStaff } from '@/lib/core/roles'
import LoginButton from '@/app/login-button'
import AdminHeader from '@/app/admin/_components/admin-header'
import BoxList, { type BoxSummary } from '@/app/admin/_components/box-list'
import { CurrentBox, currentBoxColor } from '@/app/admin/_components/box-bar'
import BoxProgress from '@/app/admin/_components/box-progress'
import { getPlayerAccess } from '@/lib/box/box-status'

// 後台首頁：選卡盒（可搜尋、依進行中 / 已結束 / 已封存分組，見 box-list）→ 流程進度與「下一步」→ 點功能按鈕進入各功能頁（按鈕依流程順序排列）
// - 會員管理、訂購明細 / 分卡清單、卡盒設定、退卡申請、開盒配卡、定價與費用都在各自的頁面；系統維護在「系統」分頁
// - 這頁只載入總覽與所選卡盒的統計數字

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
    // 統計連同卡盒代號一起存，代號不同就代表還在載入新卡盒
    const [statsState, setStatsState] = useState<{ code: string; data: Stats | null } | null>(null)

    // 先確認是管理員或助手，再載入總覽；網址帶 ?box= 時（從子頁面返回）選回原本的卡盒
    useEffect(() => {
        const init = async () => {
            const user = await loadMe()
            setMe(user)
            if (isStaff(user)) {
                const ov = await loadOverview()
                setOverview(ov)
                const wanted = new URLSearchParams(window.location.search).get('box')
                const codes = ov?.boxes.map((b) => b.code) ?? []
                setSelectedCode(wanted && codes.includes(wanted) ? wanted : (codes[0] ?? ''))
            }
            setLoading(false)
        }
        init()
    }, [])

    useEffect(() => {
        if (!selectedCode) return
        let ignore = false
        loadStats(selectedCode).then((data) => {
            if (!ignore) setStatsState({ code: selectedCode, data })
        })
        window.history.replaceState(null, '', `/admin?box=${encodeURIComponent(selectedCode)}`)
        return () => {
            ignore = true
        }
    }, [selectedCode])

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
    const access = box ? getPlayerAccess(box) : null
    // 助手：看不到卡盒設定、新增卡盒（只有管理員能做，見 lib/core/roles.ts）
    const admin = isAdmin(me)

    // 依流程順序：卡盒設定 → 訂購明細 / 分卡 → 開盒配卡 → 定價 → 露天；退卡申請隨時處理，放最後
    const actions = box
        ? [
              ...(admin ? [{ href: `/admin/settings/${enc}`, icon: '🗂️', label: '卡盒設定', hint: '預購時間・匯入卡表' }] : []),
              {
                  href: `/admin/orders/${enc}`,
                  icon: '📋',
                  // 公布配卡後同一頁就是分卡清單
                  label: box.allocatedAt ? '分卡清單' : '訂購明細',
                  hint: box.allocatedAt ? '依會員・號碼牌分卡' : '依會員・號碼牌查看',
              },
              {
                  href: `/admin/opening/${enc}`,
                  icon: '🎴',
                  label: '開盒配卡',
                  hint: box.allocatedAt ? '已公布配卡' : box.status === 'DRAFT' ? '不開團：只填開出張數' : '填開出張數・公布',
              },
              { href: `/admin/bills/${enc}`, icon: '💰', label: '定價與費用', hint: '單價・玩家費用' },
              {
                  href: `/admin/ruten/${enc}`,
                  icon: '🛒',
                  label: '露天批量上架',
                  // 準備中（不開團）的卡盒可直接用開出張數導出
                  hint: box.allocatedAt ? '導出剩卡 CSV' : box.status === 'DRAFT' ? '不開團直接導出' : '公布配卡後可用',
              },
              {
                  href: `/admin/returns/${enc}`,
                  icon: '↩️',
                  label: '退卡申請',
                  hint: box.pendingReturns > 0 ? `${box.pendingReturns} 筆待審核` : '目前沒有申請・可代為退卡',
                  alert: box.pendingReturns,
              },
          ]
        : []

    return (
        <main className="min-h-screen bg-gray-100 pb-12 text-gray-800">
            {/* 會員管理、財務、系統、說明、← 前台在頁首導覽那一排（admin-nav） */}
            <AdminHeader
                title="⚙️ 管理後台"
                subtitle="選擇卡盒後點功能進入操作"
                // 回前台整頁載入：管理員剛公開 / 修改卡盒後回前台，一定看到最新的大廳（不沿用瀏覽器裡的舊頁面）
                backHref="/"
                backLabel="前台"
                backFullReload
            />

            <div className="max-w-2xl mx-auto p-4 space-y-4">
                {/* 待審核會員、放太久沒結帳、退款 / 補收標在頁首分頁上（admin-nav）；退卡申請標在卡盒清單上（box-list） */}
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
                {/* 卡盒選擇與狀態 */}
                <div className="bg-white p-4 rounded-xl shadow-sm border border-slate-200 space-y-3">
                    {boxes.length === 0 ? (
                        <div className="flex items-center justify-between gap-2">
                            <p className="text-xs text-gray-400">尚無卡盒。</p>
                            {admin && (
                                <Link href="/admin/boxes/new" className="text-xs bg-slate-800 text-white px-3 py-1.5 rounded-lg font-bold">
                                    ＋ 新增卡盒
                                </Link>
                            )}
                        </div>
                    ) : (
                        <>
                            {/* 目前卡盒：跟卡盒功能頁頁首同樣的面板（狀態色、大字代號），下面是截單時間與訂購統計 */}
                            {box && (
                                <div className={`flex rounded-xl px-3 py-2 ${currentBoxColor(box)}`}>
                                    <CurrentBox code={box.code} box={box}>
                                        {/* 群友現在看到什麼：看不看得到、能不能下單（狀態標籤是階段名稱，這行直接講結果） */}
                                        {access && (
                                            <span className="flex items-center gap-1.5 text-sm font-bold mt-1.5 bg-white/70 rounded px-2 py-1">
                                                <span aria-hidden>{access.icon}</span>
                                                <span>{access.text}</span>
                                            </span>
                                        )}
                                        <span className="flex flex-wrap gap-x-3 gap-y-0.5 text-xs mt-1 opacity-90">
                                            {box.openAt && box.closeAt ? (
                                                <>
                                                    <span>開放 {new Date(box.openAt).toLocaleString()}</span>
                                                    <span>截單 {new Date(box.closeAt).toLocaleString()}</span>
                                                </>
                                            ) : (
                                                <span>{box.kind === 'STOCK' ? '直接上露天（不開團）' : '還沒有建立販售'}</span>
                                            )}
                                            {stats && (
                                                <span>
                                                    訂購 <strong>{stats.demandQty}</strong> 張・<strong>{stats.userCount}</strong> 人・
                                                    {stats.orderedSkuCount} 個品項（卡表 {stats.cardCount} 張卡）
                                                </span>
                                            )}
                                        </span>
                                        {stats?.cardCount === 0 && (
                                            <span className="block text-xs font-bold mt-1">⚠️ 尚未匯入卡表，請到「卡盒設定」匯入。</span>
                                        )}
                                    </CurrentBox>
                                </div>
                            )}
                            {/* 卡盒清單：搜尋代號或名稱、依進行中 / 已結束 / 已封存分組；左邊色條是狀態色 */}
                            <BoxList
                                boxes={boxes}
                                value={selectedCode}
                                onSelect={setSelectedCode}
                                listClassName="max-h-72"
                                toolbar={
                                    admin && (
                                        <Link
                                            href="/admin/boxes/new"
                                            className="shrink-0 text-xs bg-slate-800 text-white px-3 py-1.5 rounded-lg font-bold hover:bg-slate-900"
                                        >
                                            ＋ 新增
                                        </Link>
                                    )
                                }
                            />
                        </>
                    )}
                </div>

                {/* 流程進度與下一步 */}
                {box && stats && <BoxProgress box={box} stats={stats} />}

                {/* 功能按鈕 */}
                {box && (
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                        {actions.map((a) => (
                            <Link
                                key={a.href}
                                href={a.href}
                                className={`relative rounded-xl p-3 shadow-sm border text-center space-y-0.5 hover:shadow ${
                                    a.alert ? 'bg-amber-50 border-amber-300' : 'bg-white border-slate-200'
                                }`}
                            >
                                <CountBadge n={a.alert ?? 0} />
                                <div className="text-2xl">{a.icon}</div>
                                <div className="text-sm font-bold text-slate-800">{a.label}</div>
                                <div className={`text-[10px] ${a.alert ? 'text-amber-700 font-bold' : 'text-gray-400'}`}>{a.hint}</div>
                            </Link>
                        ))}
                    </div>
                )}

            </div>
        </main>
    )
}
