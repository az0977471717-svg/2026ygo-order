// 卡盒的「顯示狀態」：資料庫的 status 搭配預購時間計算而來
// 前台（大廳、預購頁）與後端下單 API 共用，確保判斷一致
// 此檔不可 import prisma，因為瀏覽器端也會使用

type BoxTiming = {
    status: string
    openAt: string | Date
    closeAt: string | Date
}

export type BoxPhase = 'NOT_YET' | 'OPEN' | 'CLOSED' | 'OTHER'

export function getBoxPhase(box: BoxTiming, now: Date = new Date()): BoxPhase {
    if (box.status !== 'OPEN') return 'OTHER'
    if (now < new Date(box.openAt)) return 'NOT_YET'
    if (now > new Date(box.closeAt)) return 'CLOSED'
    return 'OPEN'
}

export function isBoxOrderable(box: BoxTiming, now: Date = new Date()) {
    return getBoxPhase(box, now) === 'OPEN'
}

const STATUS_LABELS: Record<string, string> = {
    DRAFT: '準備中',
    ALLOCATING: '配卡中',
    SETTLED: '已結算',
    ARCHIVED: '已封存',
}

// 回傳標籤文字與 Tailwind 顏色樣式
export function getBoxStatusBadge(box: BoxTiming, now: Date = new Date()) {
    switch (getBoxPhase(box, now)) {
        case 'OPEN':
            return { label: '預購開放中', className: 'bg-emerald-100 text-emerald-800' }
        case 'CLOSED':
            return { label: '已截止', className: 'bg-red-100 text-red-700' }
        case 'NOT_YET':
            return { label: '尚未開放', className: 'bg-amber-100 text-amber-800' }
        default:
            return { label: STATUS_LABELS[box.status] ?? box.status, className: 'bg-gray-100 text-gray-700' }
    }
}
