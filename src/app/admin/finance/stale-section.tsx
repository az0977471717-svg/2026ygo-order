'use client'

import { useState } from 'react'
import Link from 'next/link'
import { formatPrice } from '@/lib/order/bill'
import { STALE_DAYS } from '@/lib/order/overdue-rules'
import { countPeople, groupUnpaidByBox, reminderMessage, type UnpaidRow } from '@/lib/order/unpaid-reminder'
import { notify } from '@/app/_components/dialog'
import { copyText } from '@/lib/core/clipboard'

// 財務頁「催結帳」分頁：定版超過 7 天還沒結帳的群友（包含結帳後買的剩卡還沒補結帳）
// 資料：/api/admin/overdue（規則見 lib/order/overdue-rules），由財務頁載入後傳進來（分頁標籤要顯示人數）
// 超過 7 天的退款 / 補收在「退款・補收」分頁標天數，不在這裡重複
// - 依卡盒分組，標題列是小計（人數、張數、金額）；每人一行（天數、張數、金額）
// - 每盒「複製提醒」：產生貼到 LINE 群組的訊息，只點名暱稱、不放張數金額（lib/order/unpaid-reminder）
//   已私下講好的人取消勾選，就不會出現在訊息裡
// - 名單固定高度、框內捲動；可搜尋暱稱 / 卡盒
// 只是提醒，不判逾期、不擋任何操作

const keyOf = (r: UnpaidRow) => `${r.boxCode}|${r.userId}|${r.shopRound ?? 0}|${r.wholeBox ? 'box' : ''}`
// 整盒預購（只有管理員看得到）跟同一盒的單卡分開一組
const groupKey = (g: { boxCode: string; wholeBox?: boolean }) => (g.wholeBox ? `${g.boxCode}#box` : g.boxCode)
const boxHref = (code: string) => `/admin/box-preorder/${encodeURIComponent(code)}`
// 群內現貨訂單到群內現貨訂單頁處理；預購到帳單頁
const shopTag = (round: number | null | undefined) => (round ? `・群內現貨 #${round}` : '')
const billHref = (code: string, round: number | null | undefined, hash = '', wholeBox = false) =>
    wholeBox ? boxHref(code) : round ? `/admin/shop-orders/${encodeURIComponent(code)}` : `/admin/bills/${encodeURIComponent(code)}${hash}`

// 停用會員配到、還沒結帳的卡（/api/admin/overdue 的 disabledUnpaid，lib/order/overdue findDisabledUnpaid）
export type DisabledUnpaidRow = { userId: string; userName: string; boxCode: string; boxName: string; shopRound: number | null; wholeBox?: boolean; archived: boolean; qty: number; amount: number }

export type UnconfirmedRow = {
    orderId: number
    userId: string
    userName: string
    boxCode: string
    boxName: string
    shopRound: number | null
    wholeBox?: boolean
    amount: number
    checkedOutAt: string
    days: number
}

function formatCheckoutTime(iso: string, days: number) {
    const d = new Date(iso)
    const now = new Date()
    const sameDay = d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate()
    if (sameDay) {
        const hh = String(d.getHours()).padStart(2, '0')
        const mm = String(d.getMinutes()).padStart(2, '0')
        return `今天 ${hh}:${mm} 結帳`
    }
    const md = `${d.getMonth() + 1}/${d.getDate()}`
    return days > 0 ? `${days} 天前結帳（${md}）` : `${md} 結帳`
}

export default function StaleSection({
    unpaid,
    disabledUnpaid,
    unconfirmed,
}: {
    unpaid: UnpaidRow[]
    disabledUnpaid: DisabledUnpaidRow[]
    unconfirmed: UnconfirmedRow[]
}) {
    return (
        <div id="stale" className="space-y-3 scroll-mt-28">
            <UnconfirmedList rows={unconfirmed} />
            <StaleList unpaid={unpaid} />
            <DisabledUnpaidList rows={disabledUnpaid} />
        </div>
    )
}

// 群友已結帳、店長／助手還沒確認收款（即時列出，超過 7 天加標 ⏰；系統不經手金流，只提醒去對帳）
function UnconfirmedList({ rows }: { rows: UnconfirmedRow[] }) {
    if (rows.length === 0) return null
    return (
        <section className="bg-white rounded-xl shadow-sm border border-sky-200">
            <h2 className="px-4 pt-3 pb-1 font-bold text-sm text-sky-900">💰 群友已結帳・待確認收款（{rows.length} 筆）</h2>
            <p className="px-4 pb-2 text-[11px] text-gray-500">群友已按結帳；實際收到款項後，點右側「去確認」到該盒按確認收款。</p>
            <ul className="mx-4 mb-3 bg-white rounded-lg border border-slate-200 divide-y divide-slate-100 text-xs">
                {rows.map((r) => (
                    <li key={r.orderId} className="flex items-center gap-2 px-3 py-2">
                        <div className="flex-1 min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                                <strong className="truncate">{r.userName}</strong>
                                {r.shopRound ? (
                                    <span className="shrink-0 text-[10px] font-bold bg-violet-100 text-violet-800 px-1.5 py-0.5 rounded">
                                        群內現貨 #{r.shopRound}
                                    </span>
                                ) : r.wholeBox ? (
                                    <span className="shrink-0 text-[10px] font-bold bg-amber-100 text-amber-800 px-1.5 py-0.5 rounded">
                                        整盒預購
                                    </span>
                                ) : (
                                    <span className="shrink-0 text-[10px] font-bold bg-slate-100 text-slate-700 px-1.5 py-0.5 rounded">
                                        單卡預購
                                    </span>
                                )}
                                {r.days >= STALE_DAYS && (
                                    <span className="shrink-0 text-[10px] font-bold bg-amber-100 text-amber-800 px-1.5 py-0.5 rounded">
                                        ⏰ {r.days} 天
                                    </span>
                                )}
                            </div>
                            <div className="text-[11px] text-gray-500 truncate mt-0.5">
                                {r.boxCode} {r.boxName}・<strong className="text-slate-700">{formatPrice(r.amount)}</strong>・
                                {formatCheckoutTime(r.checkedOutAt, r.days)}
                            </div>
                        </div>
                        <Link
                            href={billHref(r.boxCode, r.shopRound, '#players', r.wholeBox)}
                            className="shrink-0 bg-emerald-600 hover:bg-emerald-700 text-white px-2.5 py-1.5 rounded-lg font-bold"
                        >
                            去確認 →
                        </Link>
                    </li>
                ))}
            </ul>
        </section>
    )
}

// 停用的會員不能結帳、催結帳不算他們：還沒結束的盒子到退卡頁代為退卡；已結束的盒子卡無法重新分配，只讓店長知道有這筆帳
function DisabledUnpaidList({ rows }: { rows: DisabledUnpaidRow[] }) {
    if (rows.length === 0) return null
    return (
        <section className="mt-3 bg-white rounded-xl shadow-sm border border-slate-200">
            <h2 className="px-4 pt-3 pb-1 font-bold text-sm text-gray-800">停用會員未結帳（{new Set(rows.map((r) => r.userId)).size} 位）</h2>
            <p className="px-4 pb-2 text-[11px] text-gray-500">
                停用的會員不能結帳，也不算在上面的催結帳裡。還沒結束的盒子可以到退卡頁代為退卡；已結束的盒子卡無法重新分配，只是讓你知道有這筆帳。
            </p>
            <ul className="mx-4 mb-3 bg-white rounded-lg border border-slate-200 divide-y divide-slate-100 text-xs">
                {rows.map((r) => (
                    <li key={`${r.boxCode}|${r.userId}|${r.shopRound ?? 0}|${r.wholeBox ? 'box' : ''}`} className="flex items-center gap-2 px-3 py-1.5">
                        <span className="flex-1 min-w-0 truncate">
                            <strong>{r.userName}</strong>
                            <span className="text-gray-500">
                                {' '}
                                {r.boxCode} {r.boxName}{shopTag(r.shopRound)}・{r.qty} {r.wholeBox ? '盒' : '張'}・{formatPrice(r.amount)}
                            </span>
                        </span>
                        {r.archived ? (
                            <span className="shrink-0 bg-slate-100 text-slate-600 px-1.5 rounded">已結束</span>
                        ) : (
                            <Link
                                href={r.wholeBox ? boxHref(r.boxCode) : r.shopRound ? `/admin/shop-orders/${encodeURIComponent(r.boxCode)}` : `/admin/returns/${encodeURIComponent(r.boxCode)}`}
                                className="shrink-0 text-emerald-700 font-bold underline underline-offset-2"
                            >
                                {r.wholeBox ? '代為退盒' : '代為退卡'}
                            </Link>
                        )}
                    </li>
                ))}
            </ul>
        </section>
    )
}

function StaleList({ unpaid }: { unpaid: UnpaidRow[] }) {
    const [keyword, setKeyword] = useState('')
    // 取消勾選（不放進提醒訊息）的人
    const [excluded, setExcluded] = useState<Set<string>>(() => new Set())
    const [copied, setCopied] = useState<string | null>(null)

    if (unpaid.length === 0)
        return (
            <section className="bg-white rounded-xl shadow-sm border border-slate-200 px-4 py-6 text-center space-y-1">
                <p className="text-sm text-gray-500">目前沒有定版後超過 7 天還沒結帳的群友。</p>
                <p className="text-[11px] text-gray-400">還沒滿 7 天的待結帳人數與金額看「各卡盒」。</p>
            </section>
        )

    const kw = keyword.trim().toLowerCase()
    const groups = groupUnpaidByBox(
        unpaid.filter((u) => !kw || u.userName.toLowerCase().includes(kw) || `${u.boxCode} ${u.boxName}`.toLowerCase().includes(kw))
    )

    const toggle = (r: UnpaidRow) =>
        setExcluded((prev) => {
            const next = new Set(prev)
            const k = keyOf(r)
            if (next.has(k)) next.delete(k)
            else next.add(k)
            return next
        })

    const copy = async (boxCode: string) => {
        // 所見即所得：只複製目前畫面（搜尋篩選後）且勾選的群友，和按鈕人數一致
        const group = groups.find((g) => groupKey(g) === boxCode)
        if (!group) return
        const picked = group.rows.filter((r) => !excluded.has(keyOf(r)))
        if (picked.length === 0) {
            await notify('這盒沒有勾選任何人。')
            return
        }
        const names = {
            pending: picked.filter((r) => !r.supplement).map((r) => r.userName),
            supplement: picked.filter((r) => r.supplement).map((r) => r.userName),
        }
        const msg = reminderMessage(group, names, `${window.location.origin}/orders`)
        // copyText 有舊方法備援（LINE 內建瀏覽器不支援 navigator.clipboard）
        if (await copyText(msg)) {
            setCopied(boxCode)
            setTimeout(() => setCopied((c) => (c === boxCode ? null : c)), 2000)
        } else {
            await notify(`無法自動複製，請手動選取下面的文字複製：\n\n${msg}`, { title: '複製失敗' })
        }
    }

    return (
        <section className="bg-amber-50 rounded-xl border border-amber-300">
            <h2 className="px-4 pt-3 pb-1 font-bold text-sm text-amber-900">⏰ 定版後超過 7 天還沒結帳（{countPeople(unpaid)} 位）</h2>
            <p className="px-4 pb-2 text-[11px] text-amber-800">
                只是提醒；系統只知道群友有沒有按「結帳」，有沒有付錢請自行確認。按「複製提醒」可以貼到群組，訊息只列暱稱、不含張數金額；
                已經私下講好的人取消勾選就不會列進去。
            </p>
            <div className="px-4 pb-2">
                <input
                    value={keyword}
                    onChange={(e) => setKeyword(e.target.value)}
                    placeholder="搜尋暱稱 / 卡盒"
                    aria-label="搜尋暱稱或卡盒"
                    className="w-full text-sm border border-amber-200 rounded-lg px-3 py-1.5 bg-white"
                />
            </div>
            {/* 名單固定高度、框內捲動 */}
            <div className="mx-4 mb-3 max-h-[60vh] overflow-y-auto bg-white rounded-lg border border-amber-200 divide-y divide-amber-100 text-xs">
                {groups.length === 0 && <p className="py-6 text-center text-gray-400">沒有符合的群友。</p>}
                {groups.map((g) => {
                    const picked = g.rows.filter((r) => !excluded.has(keyOf(r))).length
                    return (
                        <div key={groupKey(g)}>
                            <div className="sticky top-0 z-10 flex items-center gap-2 px-3 py-2 bg-amber-100/90 backdrop-blur">
                                <span className="flex-1 min-w-0">
                                    <Link href={g.wholeBox ? boxHref(g.boxCode) : `/admin/bills/${encodeURIComponent(g.boxCode)}`} className="font-bold text-amber-900 underline underline-offset-2">
                                        {g.boxCode} {g.boxName}
                                    </Link>
                                    <span className="block text-[11px] text-amber-800">
                                        {g.rows.length} 位・{g.qty} {g.wholeBox ? '盒' : '張'}・{formatPrice(g.amount)}
                                        {g.unpricedQty > 0 && `（${g.unpricedQty} 張未定價，未計入）`}
                                    </span>
                                </span>
                                <button
                                    onClick={() => copy(groupKey(g))}
                                    disabled={picked === 0}
                                    className="shrink-0 bg-amber-600 text-white px-2.5 py-1 rounded-lg font-bold disabled:opacity-40"
                                >
                                    {copied === groupKey(g) ? '✓ 已複製' : `📋 複製提醒（${picked} 位）`}
                                </button>
                            </div>
                            {g.rows.map((u) => (
                                <label key={keyOf(u)} className="flex items-center gap-2 px-3 py-1.5 hover:bg-amber-50 cursor-pointer">
                                    <input type="checkbox" checked={!excluded.has(keyOf(u))} onChange={() => toggle(u)} aria-label={`提醒 ${u.userName}`} />
                                    <strong className="w-10 shrink-0 text-right text-red-600">{u.days} 天</strong>
                                    <span className="flex-1 min-w-0 truncate">
                                        <strong>{u.userName}</strong>
                                        <span className="text-gray-500">
                                            {' '}
                                            {u.qty} {u.wholeBox ? '盒' : '張'}・{formatPrice(u.amount)}
                                            {u.unpricedQty > 0 && <span className="text-amber-700">（{u.unpricedQty} 張未定價）</span>}
                                            {u.supplement ? '（現貨待補結帳）' : ''}
                                            {u.shopRound ? `（群內現貨 #${u.shopRound}）` : ''}
                                        </span>
                                    </span>
                                    {u.pendingReturn && <span className="shrink-0 bg-amber-100 text-amber-800 px-1.5 rounded">退卡審核中</span>}
                                </label>
                            ))}
                        </div>
                    )
                })}
            </div>
        </section>
    )
}
