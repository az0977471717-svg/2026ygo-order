// 退卡申請期限：價格定版當天（台灣時間）23:59 前
// 開盒規則：「覺得星期一價格太高可以歸還，但要在星期一就馬上告知」—— 星期一就是定版那天
// - 還沒定版：沒有期限（照原本的規則判斷能不能申請）
// - 解除定版後重新定版：以新的定版時間重新計算
// - 定版後改價（修正價格、行情調整）不會改變定版時間，期限不變
// - 期限只擋「送出新的申請」：期限前送出、還沒審核的申請，管理員照常可以審核；管理員代為退卡不受期限限制
// 前台（我的訂單）與後端 API 共用，此檔不可 import prisma

const TAIPEI_OFFSET_MS = 8 * 60 * 60 * 1000 // 台灣沒有日光節約時間，固定 UTC+8
const DAY_MS = 24 * 60 * 60 * 1000

// 截止時間：定版當天台灣時間的隔天 00:00（這個時間點起就不能再申請）；還沒定版回傳 null
export function returnDeadline(pricesLockedAt: string | Date | null | undefined): Date | null {
    if (!pricesLockedAt) return null
    const locked = new Date(pricesLockedAt).getTime()
    const taipeiDayStart = Math.floor((locked + TAIPEI_OFFSET_MS) / DAY_MS) * DAY_MS - TAIPEI_OFFSET_MS
    return new Date(taipeiDayStart + DAY_MS)
}

// 已過退卡申請期限
export function isReturnClosed(box: { pricesLockedAt: string | Date | null }, now: Date = new Date()) {
    const deadline = returnDeadline(box.pricesLockedAt)
    return !!deadline && now >= deadline
}

// 顯示用：「11/3（一）23:59」（台灣時間）
const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六']
export function formatReturnDeadline(deadline: Date) {
    const lastDay = new Date(deadline.getTime() - 1 + TAIPEI_OFFSET_MS) // 截止當天（台灣時間），用 UTC 方法讀
    return `${lastDay.getUTCMonth() + 1}/${lastDay.getUTCDate()}（${WEEKDAYS[lastDay.getUTCDay()]}）23:59`
}

export const RETURN_CLOSED_MESSAGE = '已過退卡申請期限（價格定版當天 23:59），如需退卡請聯絡管理員'
