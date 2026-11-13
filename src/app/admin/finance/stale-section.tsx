'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { formatPrice } from '@/lib/order/bill'
import { countPeople, groupUnpaidByBox, reminderMessage, type UnpaidRow } from '@/lib/order/unpaid-reminder'
import { notify } from '@/app/_components/dialog'

// 財務頁「待處理」分頁最上面：定版超過 7 天還沒結帳的群友（包含結帳後買的剩卡還沒補結帳）
// 資料：/api/admin/overdue（規則見 lib/order/overdue-rules）；超過 7 天的退款 / 補收直接在下方「未結清」標天數，不在這裡重複
// - 依卡盒分組，標題列是小計（人數、張數、金額）；每人一行（天數、張數、金額）
// - 每盒「複製提醒」：產生貼到 LINE 群組的訊息，只點名暱稱、不放張數金額（lib/order/unpaid-reminder）
//   已私下講好的人取消勾選，就不會出現在訊息裡
// - 名單固定高度、框內捲動；可搜尋暱稱 / 卡盒
// 只是提醒，不判逾期、不擋任何操作；沒有要提醒的就不顯示

const keyOf = (r: UnpaidRow) => `${r.boxCode}|${r.userId}`

export default function StaleSection() {
    const [unpaid, setUnpaid] = useState<UnpaidRow[] | null>(null)
    const [keyword, setKeyword] = useState('')
    // 取消勾選（不放進提醒訊息）的人
    const [excluded, setExcluded] = useState<Set<string>>(() => new Set())
    const [copied, setCopied] = useState<string | null>(null)

    useEffect(() => {
        let ignore = false
        fetch('/api/admin/overdue')
            .then((r) => r.json())
            .then((d) => {
                if (!ignore && d.success) setUnpaid(d.unpaid)
            })
            .catch((e) => console.error(e))
        return () => {
            ignore = true
        }
    }, [])

    useEffect(() => {
        // 從後台首頁的提醒點進來（/admin/finance#stale）：載入後捲到這裡
        if (unpaid && window.location.hash === '#stale') document.getElementById('stale')?.scrollIntoView({ block: 'start' })
    }, [unpaid])

    if (!unpaid || unpaid.length === 0) return null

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
        // 用沒有篩選過的名單：搜尋只影響畫面，不會讓訊息少列人
        const group = groupUnpaidByBox(unpaid).find((g) => g.boxCode === boxCode)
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
        try {
            await navigator.clipboard.writeText(msg)
            setCopied(boxCode)
            setTimeout(() => setCopied((c) => (c === boxCode ? null : c)), 2000)
        } catch {
            await notify(`無法自動複製，請手動選取下面的文字複製：\n\n${msg}`, { title: '複製失敗' })
        }
    }

    return (
        <section id="stale" className="bg-amber-50 rounded-xl border border-amber-300 scroll-mt-28">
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
                        <div key={g.boxCode}>
                            <div className="sticky top-0 z-10 flex items-center gap-2 px-3 py-2 bg-amber-100/90 backdrop-blur">
                                <span className="flex-1 min-w-0">
                                    <Link href={`/admin/bills/${encodeURIComponent(g.boxCode)}`} className="font-bold text-amber-900 underline underline-offset-2">
                                        {g.boxCode} {g.boxName}
                                    </Link>
                                    <span className="block text-[11px] text-amber-800">
                                        {g.rows.length} 位・{g.qty} 張・{formatPrice(g.amount)}
                                        {g.unpricedQty > 0 && `（${g.unpricedQty} 張未定價，未計入）`}
                                    </span>
                                </span>
                                <button
                                    onClick={() => copy(g.boxCode)}
                                    disabled={picked === 0}
                                    className="shrink-0 bg-amber-600 text-white px-2.5 py-1 rounded-lg font-bold disabled:opacity-40"
                                >
                                    {copied === g.boxCode ? '✓ 已複製' : `📋 複製提醒（${picked} 位）`}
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
                                            {u.qty} 張・{formatPrice(u.amount)}
                                            {u.unpricedQty > 0 && <span className="text-amber-700">（{u.unpricedQty} 張未定價）</span>}
                                            {u.supplement ? '（剩卡待補結帳）' : ''}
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
