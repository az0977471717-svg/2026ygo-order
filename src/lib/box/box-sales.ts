// 後台以卡盒（型錄）為中心：一盒的販售整理成「進行中」與「紀錄」、清單分頁、狀態標籤
// 前台與後台共用的純函式（瀏覽器端也會用，不可 import prisma）；規則見 box-sales.test.ts
// - 單卡預購（kind = PREORDER）：一盒最多一次，卡盒發售前開
// - 群內現貨（kind = SHOP）：一盒最多一個、不設期限、不結束（停止後可以再開；規則見 lib/shop/shop-rules）
// - 整盒預購（kind = BOX_PREORDER）：一盒最多一個，只有卡盒型錄，跟單卡預購並存（規則見 lib/box-preorder）
// - 上架露天（kind = STOCK）：舊資料，已併進露天・庫存，搬移後都已結束
// - 結束（status = ARCHIVED）的販售列入紀錄；其他都算進行中（包含還沒公開的單卡預購）

import { getBoxStatusBadge } from './box-status'
import { isItemMode } from './category'
import { SHOP_STATE_LABELS, shopState } from '@/lib/shop/shop-rules'
import { BOX_PHASE_LABELS, BOX_PREORDER, boxPhase } from '@/lib/box-preorder/box-preorder-rules'

export type SaleSummary = {
    id: number
    kind: string // PREORDER | SHOP | BOX_PREORDER | STOCK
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

// 這盒的庫存合計（品項上的張數，lib/box/admin-boxes 算）：ruten = 掛在露天的導出張數、露天已賣、手上現貨、已上架的品項數，
// handFree：手上現貨扣掉露天與群內現貨已賣後還剩的（每項不小於 0；不含預購剩卡，預購剩卡要讀訂單才算得出來）
export type BoxStock = { ruten: number; sold: number; onHand: number; listedItems: number; handFree: number }
export const EMPTY_STOCK: BoxStock = { ruten: 0, sold: 0, onHand: 0, listedItems: 0, handFree: 0 }

export type BoxSales = { sales: SaleSummary[]; stock?: BoxStock }

export const isEnded = (s: Pick<SaleSummary, 'status'>) => s.status === 'ARCHIVED'
export const preorderOf = (box: BoxSales) => box.sales.find((s) => s.kind === 'PREORDER') ?? null
export const activeSales = (box: BoxSales) => box.sales.filter((s) => !isEnded(s))
// 進行中的排前面：單卡預購 → 群內現貨 → 上架露天（新到舊）
const KIND_ORDER: Record<string, number> = { PREORDER: 0, BOX_PREORDER: 1, SHOP: 2 }
const kindOrder = (s: Pick<SaleSummary, 'kind'>) => KIND_ORDER[s.kind] ?? 3
export const sortedActive = (box: BoxSales) => activeSales(box).sort((a, b) => kindOrder(a) - kindOrder(b) || b.id - a.id)

// 群內現貨的狀態（準備中、預約公布、開放中、已停止）
const shopStateOf = (s: SaleSummary, now = new Date()) =>
    shopState({ status: s.status, openAt: s.openAt ? new Date(s.openAt) : null, leftoverClosedAt: s.leftoverClosedAt ? new Date(s.leftoverClosedAt) : null }, now)
// 整盒預購的狀態（準備中、預約開放、喊單中、已叫貨、已到貨）
const boxPhaseOf = (s: SaleSummary, now = new Date()) =>
    boxPhase({ status: s.status, openAt: s.openAt ? new Date(s.openAt) : null, closeAt: s.closeAt ? new Date(s.closeAt) : null, allocatedAt: s.allocatedAt ? new Date(s.allocatedAt) : null }, now)
export const boxPreorderOf = (box: BoxSales) => box.sales.find((s) => s.kind === BOX_PREORDER) ?? null
// 整盒預購一盒只開一次，只有卡盒型錄
export const canStartBoxPreorder = (box: BoxSales & { mode?: string }) => !isItemMode(box) && boxPreorderOf(box) === null
// 紀錄：結束的販售，新到舊
export const endedSales = (box: BoxSales) => box.sales.filter(isEnded).sort((a, b) => b.id - a.id)
// 販賣中：群友或露天現在買得到：單卡預購已公開（還沒結束）、群內現貨開放中或預約公布、有卡掛在露天（導出張數）、或手上現貨還有能賣的；還沒公開的單卡預購不算
// （舊的上架露天進行中也算，搬移後都會結束）
export const isSelling = (box: BoxSales) =>
    activeSales(box).some((s) => (s.kind === BOX_PREORDER ? s.status !== 'DRAFT' : s.kind === 'SHOP' ? ['OPEN', 'SCHEDULED'].includes(shopStateOf(s)) : s.kind === 'STOCK' || s.status !== 'DRAFT')) || (box.stock?.ruten ?? 0) > 0 || (box.stock?.handFree ?? 0) > 0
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

export const saleTitle = (s: Pick<SaleSummary, 'kind'>) => (s.kind === 'STOCK' ? '露天上架' : s.kind === 'SHOP' ? '群內現貨' : s.kind === BOX_PREORDER ? '整盒預購' : '單卡預購')

type Chip = { label: string; className: string; stripe: string }
const STOCK_CHIP: Chip = { label: '露天上架中', className: 'bg-sky-100 text-sky-800', stripe: 'bg-sky-500' }
const HAND_CHIP: Chip = { label: '有現貨', className: 'bg-emerald-100 text-emerald-800', stripe: 'bg-emerald-500' }
const IDLE_CHIP: Chip ={ label: '沒在賣', className: 'bg-gray-100 text-gray-700', stripe: 'bg-gray-300' }

// 一次販售的狀態標籤（後台）
export function saleChip(s: SaleSummary, now: Date = new Date()): Chip {
    if (isEnded(s)) return { label: '已結束', className: 'bg-gray-100 text-gray-700', stripe: 'bg-gray-300' }
    if (s.kind === 'STOCK') return STOCK_CHIP
    if (s.kind === 'SHOP') {
        const st = shopStateOf(s, now)
        const on = st === 'OPEN' || st === 'SCHEDULED'
        return { label: `群內現貨${SHOP_STATE_LABELS[st]}`, className: on ? 'bg-violet-100 text-violet-800' : 'bg-gray-100 text-gray-700', stripe: on ? 'bg-violet-500' : 'bg-gray-300' }
    }
    if (s.kind === BOX_PREORDER) {
        const ph = boxPhaseOf(s, now)
        const on = ph === 'OPEN' || ph === 'SCHEDULED'
        return { label: `整盒${BOX_PHASE_LABELS[ph]}`, className: on ? 'bg-amber-100 text-amber-800' : ph === 'DRAFT' ? 'bg-gray-100 text-gray-700' : 'bg-orange-100 text-orange-800', stripe: on ? 'bg-amber-500' : ph === 'DRAFT' ? 'bg-gray-300' : 'bg-orange-400' }
    }
    const badge = getBoxStatusBadge(s, now, { forAdmin: true })
    // 單卡預購還沒公開：寫清楚是哪一種販售的準備中
    return s.status === 'DRAFT' ? { ...badge, label: '單卡預購準備中' } : badge
}

// 卡盒的狀態標籤：每個進行中的販售各一個，有卡掛在露天（導出張數）加「露天上架中」、只有手上現貨加「有現貨」；都沒有就是「沒在賣」
export function boxChips(box: BoxSales, now: Date = new Date()): Chip[] {
    const chips = sortedActive(box).map((s) => saleChip(s, now))
    const hasStockSale = chips.includes(STOCK_CHIP)
    if (!hasStockSale && (box.stock?.ruten ?? 0) > 0) chips.push(STOCK_CHIP)
    else if (!hasStockSale && chips.length === 0 && (box.stock?.handFree ?? 0) > 0) chips.push(HAND_CHIP)
    return chips.length > 0 ? chips : [IDLE_CHIP]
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
