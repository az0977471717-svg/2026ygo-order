import Link from 'next/link'

// 後台首頁的流程進度：告訴管理員這個卡盒做到哪、下一步要按哪裡
// 流程：匯入卡表 → 公開預購 → 截單 → 開盒配卡（公布）→ 分卡 / 定價定版（截單後都可做，不分先後）
//      → 剩卡（群內加購、露天，可選）→ 封存結團（不再販賣時才做，可選）
// - 全部用現有資料判斷，不另外記錄進度
// - 定價定版完成 = 已定版且有人訂的品項都有價格（定版後才有人訂到的品項會再提醒）
// - 不開團（只上露天）：卡盒維持準備中，直接到開盒配卡填開出張數再導出露天

export type ProgressBox = {
    code: string
    status: string
    closeAt: string
    allocatedAt: string | null
    leftoverClosedAt: string | null
}

export type ProgressStats = {
    cardCount: number
    pricesLockedAt: string | null
    unpricedOrderedSkuCount: number
}

type StepState = 'done' | 'current' | 'warn' | 'todo' | 'optional'

type Step = { key: string; label: string; detail?: string; href: string; state: StepState }

type Next = { text: string; href?: string; action?: string }

const STATE_STYLE: Record<StepState, { icon: string; className: string }> = {
    done: { icon: '✅', className: 'bg-emerald-50 border-emerald-200 text-emerald-800' },
    current: { icon: '👉', className: 'bg-sky-50 border-sky-400 text-sky-900 font-bold ring-1 ring-sky-300' },
    warn: { icon: '⚠️', className: 'bg-amber-50 border-amber-300 text-amber-900 font-bold' },
    todo: { icon: '⚪', className: 'bg-white border-slate-200 text-gray-400' },
    optional: { icon: '◌', className: 'bg-white border-dashed border-slate-300 text-gray-500' },
}

const fmt = (iso: string) =>
    new Date(iso).toLocaleString('zh-TW', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })

export function buildProgress(box: ProgressBox, stats: ProgressStats, now: Date = new Date()): { steps: Step[]; next: Next } {
    const enc = encodeURIComponent(box.code)
    const settings = `/admin/settings/${enc}`
    const isDraft = box.status === 'DRAFT'
    const isArchived = box.status === 'ARCHIVED'
    const hasCards = stats.cardCount > 0
    const closed = !isDraft && now > new Date(box.closeAt)
    const allocated = !!box.allocatedAt
    const locked = !!stats.pricesLockedAt
    const unpriced = stats.unpricedOrderedSkuCount
    const priced = locked && unpriced === 0

    // 下一步（只挑一個最該做的）
    let next: Next
    if (isArchived) next = { text: '已封存（結團）：玩家只能結帳，大廳不顯示。要重新開放請到卡盒設定「重新開團」。', href: `${settings}#archive`, action: '卡盒設定' }
    else if (!hasCards) next = { text: '先匯入卡表（wiki 網址或貼上文字）。', href: `${settings}#import`, action: '匯入卡表' }
    else if (isDraft)
        next = {
            text: '卡表準備好了：要開團就「公開給玩家」；不開團、只上露天的話，直接到開盒配卡填開出張數再導出露天。',
            href: `${settings}#publish`,
            action: '公開給玩家',
        }
    else if (!closed) next = { text: `預購中，${fmt(box.closeAt)} 截單。截單後到「開盒配卡」填開出張數；價格可以先填，截單後再定版。`, href: `/admin/orders/${enc}`, action: '看訂購明細' }
    else if (!allocated) next = { text: '已截單：開盒後到「開盒配卡」填開出張數並公布配卡。價格也可以先定版。', href: `/admin/opening/${enc}`, action: '開盒配卡' }
    else if (!priced)
        next = {
            text: locked
                ? `有 ${unpriced} 個品項有人訂到但還沒定價，玩家結不了這些卡的帳。`
                : '配卡已公布：照分卡清單分卡，並把有人訂的品項都定價、定版，玩家才能結帳（分卡、定價不分先後）。',
            href: `/admin/bills/${enc}`,
            action: locked ? '去定價' : '定價與費用',
        }
    else
        next = {
            text: box.leftoverClosedAt
                ? '主要流程完成，群內剩卡已停售。剩卡可上露天；確定不再販賣時再到卡盒設定封存（結團）。'
                : '主要流程完成，群內剩卡加購中。剩卡要轉露天時先關閉群內加購；確定不再販賣時再封存（結團）。',
            href: `/admin/ruten/${enc}`,
            action: '露天批量上架',
        }

    const steps: Step[] = [
        { key: 'import', label: '匯入卡表', detail: hasCards ? `${stats.cardCount} 張` : undefined, href: `${settings}#import`, state: hasCards ? 'done' : 'todo' },
        { key: 'publish', label: '公開預購', detail: isDraft ? '或不開團' : undefined, href: `${settings}#publish`, state: isDraft ? 'todo' : 'done' },
        { key: 'close', label: '截單', detail: fmt(box.closeAt), href: `/admin/orders/${enc}`, state: closed ? 'done' : 'todo' },
        { key: 'allocate', label: '開盒配卡', detail: allocated ? '已公布' : undefined, href: `/admin/opening/${enc}`, state: allocated ? 'done' : 'todo' },
        // 分卡沒有「分完」的紀錄，公布配卡後一直可點
        { key: 'pick', label: '分卡', href: `/admin/orders/${enc}`, state: allocated ? 'optional' : 'todo' },
        {
            key: 'price',
            label: '定價定版',
            detail: priced ? '已定版' : locked ? `${unpriced} 項未定價` : undefined,
            href: `/admin/bills/${enc}`,
            // 截單後、配卡前也可以先定價：標成可做（虛線），配卡後才是必經的下一步
            state: priced ? 'done' : locked ? 'warn' : closed && !allocated ? 'optional' : 'todo',
        },
        {
            key: 'leftover',
            label: '剩卡・露天',
            detail: allocated ? (box.leftoverClosedAt ? '群內停售' : '群內加購中') : '可選',
            href: `/admin/ruten/${enc}`,
            state: 'optional',
        },
        { key: 'archive', label: '封存結團', detail: isArchived ? '已封存' : '不再販賣時', href: `${settings}#archive`, state: isArchived ? 'done' : 'optional' },
    ]
    // 第一個還沒完成的步驟就是目前階段（預購中時是「截單」）
    if (!isArchived) {
        const first = steps.find((s) => s.state === 'todo')
        if (first) first.state = 'current'
    }

    return { steps, next }
}

export default function BoxProgress({ box, stats }: { box: ProgressBox; stats: ProgressStats }) {
    const { steps, next } = buildProgress(box, stats)
    return (
        <div className="bg-white p-4 rounded-xl shadow-sm border border-slate-200 space-y-3">
            <div className="flex items-start justify-between gap-3 bg-sky-50 border border-sky-200 rounded-lg p-3">
                <p className="text-xs text-sky-900 leading-relaxed">
                    <span className="font-bold">下一步：</span>
                    {next.text}
                </p>
                {next.href && next.action && (
                    <Link href={next.href} className="shrink-0 text-xs bg-sky-600 text-white px-3 py-1.5 rounded-lg font-bold hover:bg-sky-700">
                        {next.action} →
                    </Link>
                )}
            </div>
            <ol className="flex flex-wrap gap-1.5">
                {steps.map((s, i) => {
                    const st = STATE_STYLE[s.state]
                    return (
                        <li key={s.key}>
                            <Link href={s.href} className={`flex items-center gap-1 border rounded-full px-2.5 py-1 text-[11px] hover:shadow-sm ${st.className}`}>
                                <span aria-hidden>{st.icon}</span>
                                <span>
                                    {i + 1}. {s.label}
                                </span>
                                {s.detail && <span className="font-normal opacity-70">・{s.detail}</span>}
                            </Link>
                        </li>
                    )
                })}
            </ol>
        </div>
    )
}
