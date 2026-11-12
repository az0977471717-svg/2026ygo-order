'use client'

import { useState, useEffect } from 'react'
import Link from 'next/link'
import { getBoxStatusBadge } from '@/lib/box/box-status'
import { loadMe, logout, type Me } from '@/lib/core/me'
import { isAdmin, isStaff } from '@/lib/core/roles'
import LoginButton from '@/app/login-button'
import AdminHeader from '@/app/admin/_components/admin-header'
import BoxPicker from '@/app/admin/_components/box-picker'
import MaintenanceToggle from '@/app/admin/_components/maintenance-toggle'
import BoxProgress from '@/app/admin/_components/box-progress'

// 後台首頁：選卡盒 → 流程進度與「下一步」→ 點功能按鈕進入各功能頁（按鈕依流程順序排列）
// - 會員審核、訂購明細 / 分卡清單、卡盒設定、退卡申請、開盒配卡、定價與費用都在各自的頁面
// - 這頁只載入總覽與所選卡盒的統計數字

type Overview = {
    pendingMembers: number
    openAdjustments: number
    stale: { unpaid: number; adjustments: number }
    auditExpiring: number
    boxes: any[]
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
                  pendingMembers: data.pendingMembers,
                  openAdjustments: data.openAdjustments,
                  stale: data.stale,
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
    const pendingMembers = overview?.pendingMembers ?? 0
    const returnBoxes = boxes.filter((b) => b.pendingReturns > 0)
    const enc = encodeURIComponent(selectedCode)
    const badge = box ? getBoxStatusBadge(box, undefined, { forAdmin: true }) : null
    const stats = statsState?.code === selectedCode ? statsState.data : null
    // 助手：看不到卡盒設定、新增卡盒、維護模式（只有管理員能做，見 lib/core/roles.ts）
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
            <AdminHeader title="⚙️ 管理後台" subtitle="選擇卡盒後點功能進入操作">
                <Link
                    href="/admin/members"
                    className="relative text-xs bg-slate-700 px-3 py-1.5 rounded font-medium hover:bg-slate-600"
                >
                    👥 會員審核
                    <CountBadge n={pendingMembers} />
                </Link>
                {/* 財務：未結清的退款 / 補收筆數 */}
                <Link
                    href="/admin/finance"
                    className="relative text-xs bg-slate-700 px-3 py-1.5 rounded font-medium hover:bg-slate-600"
                >
                    💵 財務
                    <CountBadge n={overview?.openAdjustments ?? 0} />
                </Link>
                {/* 操作紀錄：只有管理員 */}
                {admin && (
                    <Link href="/admin/logs" className="text-xs bg-slate-700 px-3 py-1.5 rounded font-medium hover:bg-slate-600">
                        📜 操作紀錄
                    </Link>
                )}
                <Link href="/help#admin" className="text-xs bg-slate-700 px-3 py-1.5 rounded font-medium hover:bg-slate-600">
                    ❓ 說明
                </Link>
                {/* 整頁載入：管理員剛公開 / 修改卡盒後回前台，一定看到最新的大廳（刻意不用 Link，不沿用瀏覽器裡的舊頁面） */}
                {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
                <a href="/" className="text-xs bg-slate-700 px-3 py-1.5 rounded font-medium hover:bg-slate-600">
                    前台 🃏
                </a>
            </AdminHeader>

            <div className="max-w-2xl mx-auto p-4 space-y-4">
                {pendingMembers > 0 && (
                    <Link
                        href="/admin/members"
                        className="flex items-center justify-between bg-amber-50 border border-amber-300 text-amber-800 text-sm px-3 py-2 rounded-lg"
                    >
                        <span>👥 有 <strong>{pendingMembers}</strong> 位會員等待審核</span>
                        <span className="text-xs font-bold">前往審核 →</span>
                    </Link>
                )}
                {/* 放太久沒處理：定版超過 7 天沒結帳、退款 / 補收超過 7 天沒結清，名單在財務頁 */}
                {overview && overview.stale.unpaid + overview.stale.adjustments > 0 && (
                    <Link
                        href={overview.stale.unpaid > 0 ? '/admin/finance#stale' : '/admin/finance#open'}
                        className="flex items-center justify-between gap-2 bg-amber-50 border border-amber-300 text-amber-800 text-sm px-3 py-2 rounded-lg"
                    >
                        <span>
                            ⏰{' '}
                            {[
                                overview.stale.unpaid > 0 && (
                                    <span key="u">
                                        有 <strong>{overview.stale.unpaid}</strong> 位群友定版後超過 7 天還沒結帳
                                    </span>
                                ),
                                overview.stale.adjustments > 0 && (
                                    <span key="a">
                                        <strong>{overview.stale.adjustments}</strong> 筆退款 / 補收超過 7 天沒結清
                                    </span>
                                ),
                            ]
                                .filter(Boolean)
                                .flatMap((el, i) => (i === 0 ? [el] : ['；', el]))}
                        </span>
                        <span className="shrink-0 text-xs font-bold">查看名單 →</span>
                    </Link>
                )}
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
                {/* 所有卡盒的退卡申請：不用切換卡盒就看得到哪一盒有人申請，點了直接進該盒的審核頁 */}
                {returnBoxes.length > 0 && (
                    <div className="bg-amber-50 border border-amber-300 text-amber-800 text-sm px-3 py-2 rounded-lg space-y-1.5">
                        <p>
                            ↩️ 有 <strong>{returnBoxes.reduce((sum, b) => sum + b.pendingReturns, 0)}</strong> 筆退卡申請待審核
                        </p>
                        <div className="flex flex-wrap gap-1.5">
                            {returnBoxes.map((b) => (
                                <Link
                                    key={b.code}
                                    href={`/admin/returns/${encodeURIComponent(b.code)}`}
                                    className="text-xs font-bold bg-white border border-amber-300 px-2 py-1 rounded hover:bg-amber-100"
                                >
                                    {b.code} {b.name}（{b.pendingReturns}）→
                                </Link>
                            ))}
                        </div>
                    </div>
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
                            <div className="flex items-center gap-3">
                                <label htmlFor="box-select" className="text-sm font-bold text-slate-700 shrink-0">卡盒</label>
                                {/* 自訂下拉選單：文字單行，選中的太長時走馬燈、選項太長時可左右滑動 */}
                                <BoxPicker
                                    id="box-select"
                                    value={selectedCode}
                                    onChange={setSelectedCode}
                                    options={boxes.map((b) => ({
                                        value: b.code,
                                        label: `${b.status === 'ARCHIVED' ? '📁 ' : ''}${b.code} - ${b.name}（${getBoxStatusBadge(b, undefined, { forAdmin: true }).label}）${
                                            b.pendingReturns > 0 ? `・退卡 ${b.pendingReturns}` : ''
                                        }`,
                                    }))}
                                />
                                {admin && (
                                    <Link
                                        href="/admin/boxes/new"
                                        className="shrink-0 text-xs bg-slate-800 text-white px-3 py-1.5 rounded-lg font-bold hover:bg-slate-900"
                                    >
                                        ＋ 新增
                                    </Link>
                                )}
                            </div>
                            {box && badge && (
                                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-gray-500">
                                    <span className={`${badge.className} font-semibold px-2 py-0.5 rounded`}>{badge.label}</span>
                                    <span>截單 {new Date(box.closeAt).toLocaleString()}</span>
                                    {stats && (
                                        <span>
                                            訂購 <strong className="text-gray-800">{stats.demandQty}</strong> 張・
                                            <strong className="text-gray-800">{stats.userCount}</strong> 人・
                                            {stats.orderedSkuCount} 個品項（卡表 {stats.cardCount} 張卡）
                                        </span>
                                    )}
                                    {stats?.cardCount === 0 && (
                                        <span className="text-amber-700">尚未匯入卡表，請到「卡盒設定」匯入。</span>
                                    )}
                                </div>
                            )}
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

                {/* 系統維護：緊急煞車，發現異常、部署新版本、直接修資料時讓玩家暫時無法使用 */}
                {admin && <MaintenanceToggle />}
            </div>
        </main>
    )
}
