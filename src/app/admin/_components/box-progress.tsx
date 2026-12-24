import Link from 'next/link'

// 後台首頁單卡預購的流程進度：告訴管理員這次預購做到哪、下一步要按哪裡（上架露天另外顯示，見 admin/page）
// - 下一步：大字標題 + 一句說明 + 按鈕（只挑一個最該做的）
// - 主線（依序）：公開預購 → 截單 → 開盒配卡（公布）→ 定價定版 → 剩卡轉露天，畫成進度條
//   定價在截單後、配卡前就可以先做（標「可先做」），配卡公布後才是目前這一步
//   剩卡轉露天 = 剩卡導出過露天（群內剩卡加購可以同時開著）
// - 分卡、結束是選用的、沒有「做完」的紀錄，不放進主線（從下方功能按鈕、卡盒設定進入）
// - 全部用現有資料判斷，不另外記錄進度
// - 定價定版完成 = 已定版且有人訂的品項都有價格（定版後才有人訂到的品項會再提醒）

export type ProgressBox = {
    code: string
    status: string
    openAt: string | null
    closeAt: string | null
    allocatedAt: string | null
    leftoverClosedAt: string | null
}

export type ProgressStats = {
    cardCount: number
    pricesLockedAt: string | null
    unpricedOrderedSkuCount: number
    rutenExportedCount: number // 庫存導出過露天的品項數
}

// done 完成、current 目前這一步、warn 完成過但又有問題、early 還沒輪到但可以先做、todo 還沒輪到
// scheduled 已公開但還沒到開放時間（群友還看不到，時間到自動開放）：算目前這一步，不打勾
type StepState = 'done' | 'current' | 'scheduled' | 'warn' | 'early' | 'todo'
type Step = { key: string; label: string; href: string; state: StepState }

type Tone = 'info' | 'warn' | 'done' | 'archived'
type Next = { title: string; text: string; href: string; action: string; tone: Tone }

const fmt = (iso: string | null) =>
    iso === null
        ? '—'
        : new Date(iso).toLocaleString('zh-TW', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })

export function buildProgress(box: ProgressBox, stats: ProgressStats, now: Date = new Date()): { steps: Step[]; next: Next } {
    const enc = encodeURIComponent(box.code)
    const settings = `/admin/settings/${enc}`
    const isDraft = box.status === 'DRAFT'
    const isArchived = box.status === 'ARCHIVED'
    const notYetOpen = box.status === 'OPEN' && box.openAt !== null && now < new Date(box.openAt)
    const closed = !isDraft && box.closeAt !== null && now > new Date(box.closeAt)
    const allocated = !!box.allocatedAt
    const locked = !!stats.pricesLockedAt
    const unpriced = stats.unpricedOrderedSkuCount
    const priced = locked && unpriced === 0
    const exported = stats.rutenExportedCount > 0

    // 下一步（只挑一個最該做的）
    let next: Next
    if (isArchived)
        next = { title: '單卡預購已結束', text: '群友只能結帳；想繼續長期賣可到「庫存與露天」開群內現貨或上露天', href: `/admin/orders/${enc}`, action: '訂購明細', tone: 'archived' }
    else if (isDraft && stats.cardCount === 0)
        next = {
            title: '先匯入卡表',
            text: '這盒還沒有卡片，請先到「型錄與卡表」匯入卡表再公開',
            href: `${settings}#import`,
            action: '匯入卡表',
            tone: 'warn',
        }
    else if (isDraft)
        next = { title: '公開給群友', text: '公開後，到開放時間群友就能預購', href: `${settings}#publish`, action: '公開給群友', tone: 'info' }
    else if (notYetOpen)
        next = {
            title: '等待開放',
            text: `已公開，${fmt(box.openAt)} 自動開放給群友（之前群友看不到）`,
            href: `${settings}#publish`,
            action: '卡盒設定',
            tone: 'info',
        }
    else if (!closed)
        next = { title: '等待截單', text: `${fmt(box.closeAt)} 截單，價格可以先填`, href: `/admin/orders/${enc}`, action: '訂購明細', tone: 'info' }
    else if (!allocated) next = { title: '開盒配卡', text: '填開出張數並公布', href: `/admin/opening/${enc}`, action: '開盒配卡', tone: 'info' }
    else if (!priced)
        next = locked
            ? { title: `⚠️ ${unpriced} 個品項未定價`, text: '這些卡群友結不了帳', href: `/admin/bills/${enc}`, action: '去定價', tone: 'warn' }
            : { title: '定價定版', text: '有人訂的品項都定價、定版後才能結帳', href: `/admin/bills/${enc}`, action: '去定價', tone: 'info' }
    else if (!exported)
        next = {
            title: '庫存轉露天',
            text: '剩下的卡導出露天；群內現貨加購可以繼續開著',
            href: `/admin/ruten/${enc}`,
            action: '庫存與露天',
            tone: 'info',
        }
    else
        next = {
            title: '主要流程完成',
            text: '群友都結帳、庫存也上露天後，到卡盒設定按「結束」',
            href: `${settings}#archive`,
            action: '卡盒設定',
            tone: 'done',
        }

    const steps: Step[] = [
        { key: 'publish', label: '公開預購', href: `${settings}#publish`, state: isDraft ? 'todo' : notYetOpen ? 'scheduled' : 'done' },
        { key: 'close', label: '截單', href: `/admin/orders/${enc}`, state: closed ? 'done' : 'todo' },
        { key: 'allocate', label: '開盒配卡', href: `/admin/opening/${enc}`, state: allocated ? 'done' : 'todo' },
        {
            key: 'price',
            label: '定價定版',
            href: `/admin/bills/${enc}`,
            state: priced ? 'done' : locked ? 'warn' : closed && !allocated ? 'early' : 'todo',
        },
        { key: 'ruten', label: '庫存轉露天', href: `/admin/ruten/${enc}`, state: exported ? 'done' : 'todo' },
    ]
    // 第一個還沒完成的步驟就是目前這一步（預購中時是「截單」）；等待開放時目前這一步就是「公開預購」
    if (!isArchived && !notYetOpen) {
        const first = steps.find((s) => s.state === 'todo')
        if (first) first.state = 'current'
    }

    return { steps, next }
}

const TONE: Record<Tone, { box: string; button: string }> = {
    info: { box: 'bg-sky-50 border-sky-200 text-sky-900', button: 'bg-sky-600 hover:bg-sky-700' },
    warn: { box: 'bg-amber-50 border-amber-300 text-amber-900', button: 'bg-amber-600 hover:bg-amber-700' },
    done: { box: 'bg-emerald-50 border-emerald-200 text-emerald-900', button: 'bg-emerald-600 hover:bg-emerald-700' },
    archived: { box: 'bg-gray-50 border-gray-200 text-gray-700', button: 'bg-gray-600 hover:bg-gray-700' },
}

const DOT: Record<StepState, string> = {
    done: 'bg-emerald-500 border-emerald-500 text-white',
    current: 'bg-sky-600 border-sky-600 text-white ring-4 ring-sky-200',
    scheduled: 'bg-white border-sky-600 border-dashed text-sky-600 ring-4 ring-sky-100',
    warn: 'bg-amber-400 border-amber-400 text-white ring-4 ring-amber-100',
    early: 'bg-white border-sky-400 border-dashed text-sky-600',
    todo: 'bg-white border-slate-300 text-slate-400',
}

export default function BoxProgress({ box, stats, admin = true }: { box: ProgressBox; stats: ProgressStats; admin?: boolean }) {
    const { steps, next } = buildProgress(box, stats)
    const tone = TONE[next.tone]
    const isAdminRoute = (href: string) => href.startsWith('/admin/settings/')
    const nextAdminOnly = !admin && isAdminRoute(next.href)
    return (
        <div className="bg-white p-4 rounded-xl shadow-sm border border-slate-200 space-y-4">
            {/* 下一步 */}
            <div className={`flex items-center justify-between gap-3 border rounded-lg px-3 py-2.5 ${tone.box}`}>
                <div className="min-w-0">
                    <p className="text-[10px] font-bold opacity-60">下一步</p>
                    <p className="text-base font-black leading-snug">{next.title}</p>
                    <p className="text-xs opacity-80">{next.text}</p>
                </div>
                {nextAdminOnly ? (
                    <span className="shrink-0 text-xs px-3 py-2 rounded-lg font-bold bg-white/70 border border-current/20 opacity-80">
                        請管理員處理
                    </span>
                ) : (
                    <Link href={next.href} className={`shrink-0 text-xs text-white px-3 py-2 rounded-lg font-bold ${tone.button}`}>
                        {next.action} →
                    </Link>
                )}
            </div>

            {/* 主線進度條 */}
            <ol className="flex">
                {steps.map((s, i) => {
                    const last = i === steps.length - 1
                    const lockedForAssistant = !admin && isAdminRoute(s.href)
                    const rutenBlocked = s.key === 'ruten' && (!box.allocatedAt || !stats.pricesLockedAt)
                    const nonClickable = lockedForAssistant || rutenBlocked
                    const content = (
                        <>
                            <span
                                className={`w-7 h-7 rounded-full border-2 flex items-center justify-center text-xs font-bold ${
                                    nonClickable ? '' : 'group-hover:scale-110 transition-transform'
                                } ${DOT[s.state]}`}
                            >
                                {s.state === 'done' ? '✓' : s.state === 'warn' ? '!' : i + 1}
                            </span>
                            <span
                                className={`text-[11px] text-center leading-tight ${
                                    s.state === 'current' || s.state === 'scheduled' || s.state === 'warn'
                                        ? 'font-bold text-slate-800'
                                        : s.state === 'done'
                                          ? 'text-emerald-700'
                                          : 'text-slate-400'
                                }`}
                            >
                                {s.label}
                                {s.state === 'early' && <span className="block text-[10px] text-sky-600">可先做</span>}
                                {s.state === 'scheduled' && <span className="block text-[10px] text-sky-600">等待開放</span>}
                            </span>
                        </>
                    )
                    return (
                        <li key={s.key} className="relative flex-1 min-w-0">
                            {/* 跟下一步之間的連接線：這一步做完就是綠色 */}
                            {!last && (
                                <span
                                    aria-hidden
                                    className={`absolute top-3.5 left-1/2 w-full h-0.5 ${s.state === 'done' ? 'bg-emerald-400' : 'bg-slate-200'}`}
                                />
                            )}
                            {nonClickable ? (
                                <div
                                    title={rutenBlocked ? '公布配卡與定版價格後才能導出庫存到露天' : undefined}
                                    className="relative flex flex-col items-center gap-1 opacity-75"
                                >
                                    {content}
                                </div>
                            ) : (
                                <Link href={s.href} className="relative flex flex-col items-center gap-1 group">
                                    {content}
                                </Link>
                            )}
                        </li>
                    )
                })}
            </ol>
        </div>
    )
}
