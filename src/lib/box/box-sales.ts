// 後台以卡盒（型錄）為中心：一盒的販售整理成「進行中」與「紀錄」、清單分頁、狀態標籤
// 前台與後台共用的純函式（瀏覽器端也會用，不可 import prisma）；規則見 box-sales.test.ts
// - 單卡預購（kind = PREORDER）：一盒最多一次，卡盒發售前開
// - 上架露天（kind = STOCK）：同時只能開一次（補貨在那次加張數），結束後可以再開；可以跟單卡預購同時進行
// - 結束（status = ARCHIVED）的販售列入紀錄；其他都算進行中（包含還沒公開的單卡預購）

import { getBoxStatusBadge } from './box-status'
import { isItemMode } from './category'

export type SaleSummary = {
    id: number
    kind: string // PREORDER | STOCK
    status: string
    openAt: string | null
    closeAt: string | null
    allocatedAt: string | null
    pricesLockedAt: string | null
    leftoverClosedAt: string | null
    createdAt: string
    totalQty: number // 上架露天：目前手上張數合計；單卡預購不用（0）
    stockItems: number // 上架露天：要上架的品項數（手上張數大於 0 或導出過的）；單卡預購不用（0）
    exportedItems: number // 有導出標記的品項數（清除導出標記的不算）；單卡預購是庫存導出
    exportedQty: number // 這些品項最後一次導出的張數合計
}

export type BoxSales = { sales: SaleSummary[] }

export const isEnded = (s: Pick<SaleSummary, 'status'>) => s.status === 'ARCHIVED'
export const preorderOf = (box: BoxSales) => box.sales.find((s) => s.kind === 'PREORDER') ?? null
export const activeSales = (box: BoxSales) => box.sales.filter((s) => !isEnded(s))
// 進行中的排前面：單卡預購 → 上架露天（新到舊）
export const sortedActive = (box: BoxSales) =>
    activeSales(box).sort((a, b) => Number(a.kind !== 'PREORDER') - Number(b.kind !== 'PREORDER') || b.id - a.id)
// 紀錄：結束的販售，新到舊
export const endedSales = (box: BoxSales) => box.sales.filter(isEnded).sort((a, b) => b.id - a.id)
// 販賣中：群友或露天現在買得到（露天上架中、單卡預購已公開）；還沒公開的單卡預購不算
export const isSelling = (box: BoxSales) => activeSales(box).some((s) => s.kind === 'STOCK' || s.status !== 'DRAFT')
// 單卡預購一盒只開一次：周邊商品不開放單卡預購；開過（不論結束沒有）就不能再開
export const canStartPreorder = (box: BoxSales & { mode?: string }) => !isItemMode(box) && preorderOf(box) === null
// 進行中的露天上架（同時只能一次）；沒有回傳 null
export const activeStock = (box: BoxSales) => box.sales.find((s) => s.kind === 'STOCK' && !isEnded(s)) ?? null

// 剩卡轉露天照流程走：公布配卡、定版價格都做完才開始（剩卡 = 配完群友剩下的；露天價用群友價算，定版前群友價還會變）
// 回傳還差的步驟（依順序，空陣列 = 可以開始）；結束了的預購照樣可以看剩卡導出
export function leftoverRutenMissing(s: Pick<SaleSummary, 'allocatedAt' | 'pricesLockedAt'>): ('allocate' | 'lock')[] {
    const missing: ('allocate' | 'lock')[] = []
    if (!s.allocatedAt) missing.push('allocate')
    if (!s.pricesLockedAt) missing.push('lock')
    return missing
}

// 導出露天的狀況（後台首頁的露天上架卡片與販售紀錄）：「導出過 3 項・5 張」或「沒導出過」
export const exportSummary = (s: Pick<SaleSummary, 'exportedItems' | 'exportedQty'>, unit = '張') =>
    s.exportedItems > 0 ? `導出過 ${s.exportedItems} 項・${s.exportedQty} ${unit}` : '沒導出過'

export const saleTitle = (s: Pick<SaleSummary, 'kind'>) => (s.kind === 'STOCK' ? '露天上架' : '單卡預購')

type Chip = { label: string; className: string; stripe: string }
const STOCK_CHIP: Chip = { label: '露天上架中', className: 'bg-sky-100 text-sky-800', stripe: 'bg-sky-500' }
const IDLE_CHIP: Chip = { label: '沒在賣', className: 'bg-gray-100 text-gray-700', stripe: 'bg-gray-300' }

// 一次販售的狀態標籤（後台）
export function saleChip(s: SaleSummary, now: Date = new Date()): Chip {
    if (isEnded(s)) return { label: '已結束', className: 'bg-gray-100 text-gray-700', stripe: 'bg-gray-300' }
    if (s.kind === 'STOCK') return STOCK_CHIP
    const badge = getBoxStatusBadge(s, now, { forAdmin: true })
    // 單卡預購還沒公開：寫清楚是哪一種販售的準備中
    return s.status === 'DRAFT' ? { ...badge, label: '單卡預購準備中' } : badge
}

// 卡盒的狀態標籤：每個進行中的販售各一個；都沒有就是「沒在賣」
export function boxChips(box: BoxSales, now: Date = new Date()): Chip[] {
    const active = sortedActive(box)
    return active.length > 0 ? active.map((s) => saleChip(s, now)) : [IDLE_CHIP]
}

// ---------- 卡盒清單：分頁、搜尋、依年份分段 ----------

// 販賣中 / 準備中（其他全部：單卡預購還沒公開、只在型錄還沒賣、賣完都結束的）
export type BoxTab = 'SELLING' | 'PREP'
export const BOX_TABS: { key: BoxTab; label: string }[] = [
    { key: 'SELLING', label: '販賣中' },
    { key: 'PREP', label: '準備中' },
]

type ListBox = BoxSales & { code: string; name: string; releaseDate: string; mode?: string; category: string }

export const ITEM_GROUP_LABEL = '📦 周邊'

export function inTab(box: BoxSales, tab: BoxTab) {
    return tab === 'SELLING' ? isSelling(box) : !isSelling(box)
}

// 依代號或名稱搜尋（不分大小寫、忽略前後空白）；空字串回傳全部
export function matchBox(box: { code: string; name: string }, query: string) {
    const q = query.trim().toLowerCase()
    return !q || box.code.toLowerCase().includes(q) || box.name.toLowerCase().includes(q)
}

// 卡盒依發售日新到舊分成年份段落：[{ year: '2026', boxes }]；周邊排在最後「📦 周邊」一段，不推擠進行中的卡盒
export function groupByYear<T extends Pick<ListBox, 'releaseDate' | 'mode'>>(boxes: T[]): { year: string; boxes: T[] }[] {
    const items = boxes.filter((b) => isItemMode(b))
    const catalogs = boxes.filter((b) => !isItemMode(b))
    const sorted = [...catalogs].sort((a, b) => b.releaseDate.localeCompare(a.releaseDate))
    const groups: { year: string; boxes: T[] }[] = []
    for (const b of sorted) {
        const year = String(new Date(b.releaseDate).getFullYear())
        const last = groups.at(-1)
        if (last?.year === year) last.boxes.push(b)
        else groups.push({ year, boxes: [b] })
    }
    if (items.length > 0) groups.push({ year: ITEM_GROUP_LABEL, boxes: items })
    return groups
}

// 依分類篩選（null = 全部分類）；列表顯示、分頁筆數與退卡待審核計數共用，避免統計跟畫面不一致
export function matchesCategory(box: Pick<ListBox, 'category'>, category: string | null) {
    return category === null || box.category === category
}

// 型錄裡有幾種分類（只有一種時不顯示分類篩選）
export const categoriesOf = (boxes: Pick<ListBox, 'category'>[]) => [...new Set(boxes.map((b) => b.category))].sort()

// ---------- 最近用過（存在瀏覽器） ----------
export const RECENT_MAX = 5

// 把剛選的卡盒放到最前面，去重、最多 RECENT_MAX 個
export function pushRecent(recent: string[], code: string): string[] {
    return [code, ...recent.filter((c) => c !== code)].slice(0, RECENT_MAX)
}
