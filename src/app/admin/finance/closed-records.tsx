'use client'

import { useEffect, useRef, useState } from 'react'
import { formatPrice } from '@/lib/order/bill'

// 財務頁的「已結清紀錄」：可依玩家、卡盒、類型、結清月份篩選，一次 50 筆、可載入更多
// 篩選交給伺服器查（/api/admin/adjustments?status=CLOSED&...），不受筆數限制

type ClosedRecord = {
    id: number
    amount: number
    reason: string
    source: string
    createdAt: string
    closedAt: string | null
    closeNote: string | null
    userName: string
    boxCode: string
    boxName: string
    closedBySelf: boolean
    closedByName: string | null
}
type Filters = { q: string; box: string; dir: '' | 'REFUND' | 'CHARGE'; month: string }

const EMPTY: Filters = { q: '', box: '', dir: '', month: '' }

// 調整的來源
const SOURCE_LABEL: Record<string, string> = {
    MANUAL: '手動',
    PRICE_CHANGE: '修正價格',
    LEFTOVER_CHECKOUT: '現貨補結帳',
}

function buildUrl(f: Filters, cursor: number | null) {
    const sp = new URLSearchParams({ status: 'CLOSED' })
    if (f.q.trim()) sp.set('q', f.q.trim())
    if (f.box) sp.set('box', f.box)
    if (f.dir) sp.set('dir', f.dir)
    if (f.month) sp.set('month', f.month)
    if (cursor) sp.set('cursor', String(cursor))
    return `/api/admin/adjustments?${sp}`
}

async function fetchPage(f: Filters, cursor: number | null): Promise<{ rows: ClosedRecord[]; next: number | null } | null> {
    try {
        const res = await fetch(buildUrl(f, cursor))
        const data = await res.json()
        if (!data.success) return null
        return { rows: data.adjustments, next: data.nextCursor }
    } catch (e) {
        console.error(e)
        return null
    }
}

// refreshKey：未結清有變動（結清、新增）時由財務頁遞增，紀錄自動重新載入
export default function ClosedRecords({ boxes, refreshKey }: { boxes: { code: string; name: string }[]; refreshKey: number }) {
    const [draft, setDraft] = useState<Filters>(EMPTY) // 輸入中的篩選
    const [applied, setApplied] = useState<Filters>(EMPTY) // 已套用的篩選
    const [rows, setRows] = useState<ClosedRecord[] | null>(null)
    const [next, setNext] = useState<number | null>(null)
    const [loadingMore, setLoadingMore] = useState(false)
    const [error, setError] = useState('')
    // 每次從第一頁重新載入就換一個編號；「載入更多」回來時編號不同（篩選換了）就丟掉，避免混進舊條件的資料
    const loadId = useRef(0)

    // 切到此分頁、改篩選、外部有變動時從第一頁重新載入
    useEffect(() => {
        let ignore = false
        const id = ++loadId.current
        fetchPage(applied, null).then((r) => {
            if (ignore || id !== loadId.current) return
            setError(r ? '' : '載入失敗，請稍後再試')
            setRows(r?.rows ?? [])
            setNext(r?.next ?? null)
        })
        return () => {
            ignore = true
        }
    }, [applied, refreshKey])

    const loadMore = async () => {
        if (!next) return
        setLoadingMore(true)
        const id = loadId.current
        const r = await fetchPage(applied, next)
        setLoadingMore(false)
        if (id !== loadId.current) return
        if (!r) {
            setError('載入失敗，請稍後再試')
            return
        }
        setRows((prev) => [...(prev ?? []), ...r.rows])
        setNext(r.next)
    }

    const apply = (f: Filters) => {
        loadId.current += 1 // 進行中的「載入更多」作廢
        setRows(null)
        setNext(null)
        setApplied(f)
    }
    const filtered = applied.q.trim() || applied.box || applied.dir || applied.month
    const field = 'border rounded-lg px-2 py-1.5 bg-gray-50 text-xs'

    return (
        <section className="bg-white rounded-xl shadow-sm border border-slate-200">
            <h2 className="px-4 py-3 text-sm font-bold text-slate-700">✅ 已結清紀錄</h2>
            <div className="border-t">
                    {/* 篩選：玩家名稱按 Enter 或「查詢」套用；下拉與月份選了就套用 */}
                    <form
                        onSubmit={(e) => {
                            e.preventDefault()
                            apply(draft)
                        }}
                        className="px-4 py-3 grid grid-cols-2 sm:grid-cols-4 gap-2 bg-gray-50/50"
                    >
                        <input
                            value={draft.q}
                            onChange={(e) => setDraft({ ...draft, q: e.target.value })}
                            placeholder="玩家名稱"
                            aria-label="玩家名稱"
                            className={`${field} col-span-2 sm:col-span-1`}
                        />
                        <select
                            value={draft.box}
                            onChange={(e) => {
                                const f = { ...draft, box: e.target.value }
                                setDraft(f)
                                apply(f)
                            }}
                            aria-label="卡盒"
                            className={field}
                        >
                            <option value="">全部卡盒</option>
                            {boxes.map((b) => (
                                <option key={b.code} value={b.code}>
                                    {b.code} {b.name}
                                </option>
                            ))}
                        </select>
                        <select
                            value={draft.dir}
                            onChange={(e) => {
                                const f = { ...draft, dir: e.target.value as Filters['dir'] }
                                setDraft(f)
                                apply(f)
                            }}
                            aria-label="類型"
                            className={field}
                        >
                            <option value="">退款與補收</option>
                            <option value="REFUND">只看退款</option>
                            <option value="CHARGE">只看補收</option>
                        </select>
                        <label className="col-span-2 sm:col-span-1 flex items-center gap-2 text-xs text-gray-500">
                            <span className="shrink-0">結清月份</span>
                            <input
                                type="month"
                                value={draft.month}
                                onChange={(e) => {
                                    const f = { ...draft, month: e.target.value }
                                    setDraft(f)
                                    apply(f)
                                }}
                                aria-label="結清月份"
                                title="結清月份"
                                className={`${field} flex-1 min-w-0`}
                            />
                        </label>
                        <div className="col-span-2 sm:col-span-4 flex gap-2">
                            <button type="submit" className="flex-1 bg-slate-800 text-white rounded-lg py-1.5 text-xs font-bold">
                                查詢
                            </button>
                            {filtered && (
                                <button
                                    type="button"
                                    onClick={() => {
                                        setDraft(EMPTY)
                                        apply(EMPTY)
                                    }}
                                    className="px-3 bg-white border rounded-lg text-xs text-gray-600"
                                >
                                    清除篩選
                                </button>
                            )}
                        </div>
                    </form>

                    {error && <p className="px-4 py-2 text-xs text-red-600">{error}</p>}
                    <div className="divide-y border-t text-xs">
                        {rows === null ? (
                            <p className="px-4 py-3 text-gray-400">載入中...</p>
                        ) : rows.length === 0 ? (
                            <p className="px-4 py-3 text-gray-400">{filtered ? '沒有符合條件的紀錄。' : '沒有紀錄。'}</p>
                        ) : (
                            rows.map((a) => (
                                <div key={a.id} className="px-4 py-2.5 space-y-1">
                                    <div className="flex items-start gap-2">
                                        <span
                                            className={`shrink-0 px-1.5 rounded font-bold ${
                                                a.amount < 0 ? 'bg-emerald-50 text-emerald-700' : 'bg-red-50 text-red-600'
                                            }`}
                                        >
                                            {a.amount < 0 ? '退款' : '補收'}
                                        </span>
                                        <span className="flex-1 min-w-0">
                                            <span className="font-bold text-gray-700">{a.userName}</span>
                                            <span className="text-gray-400">・{a.boxCode}</span>
                                            <span className="block text-gray-600">{a.reason}</span>
                                        </span>
                                        <span className="shrink-0 font-bold text-gray-700">{formatPrice(Math.abs(a.amount))}</span>
                                    </div>
                                    {/* 來源・建立 → 結清・誰結清的・備註 */}
                                    <div className="pl-9 text-[10px] text-gray-400 flex flex-wrap gap-x-2">
                                        <span className="bg-gray-100 text-gray-500 px-1 rounded">{SOURCE_LABEL[a.source] ?? a.source}</span>
                                        <span>
                                            {new Date(a.createdAt).toLocaleDateString()} 建立
                                            {a.closedAt && ` → ${new Date(a.closedAt).toLocaleString()} 結清`}
                                        </span>
                                        <span>{a.closedBySelf ? '玩家自己確認' : a.closedByName ? `管理員 ${a.closedByName}` : ''}</span>
                                        {a.closeNote && <span className="text-gray-500">備註：{a.closeNote}</span>}
                                    </div>
                                </div>
                            ))
                        )}
                    </div>
                    {next && (
                        <button
                            onClick={loadMore}
                            disabled={loadingMore}
                            className="w-full border-t px-4 py-2 text-xs text-gray-500 hover:bg-gray-50 disabled:opacity-50"
                        >
                            {loadingMore ? '載入中...' : '載入更多 ▼'}
                        </button>
                    )}
                </div>
        </section>
    )
}
