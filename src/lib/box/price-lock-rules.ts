// 價格定版的時間規則：前台（後台定價頁的按鈕與提示）與後端 API（/api/admin/boxes/[code]/price-lock）共用
// 此檔不可 import prisma，因為瀏覽器端也會使用
//
// - 截單前不能定版：預購期間還會有人訂新的品項（定版後才訂的沒價格，結不了帳），
//   而且退卡期限從定版當天起算（lib/returns/return-deadline），太早定版群友還沒下完單期限就過了
// - 截單後、還沒公布配卡可以定版，但退卡期限一樣從定版當天起算，群友可能還沒看到配卡結果就過了期限，
//   後台要先提醒（earlyLockWarning）

// closeAt：截單時間；沒有預購時間（不開團）的販售沒有「截單前」可言，隨時可以定版
// status：販售狀態（DRAFT 準備中、ARCHIVED 已封存…）；沒給就不檢查狀態
type BoxForLock = { closeAt: string | Date | null; allocatedAt: string | Date | null; status?: string }

export const LOCK_BEFORE_CLOSE_MESSAGE = '還沒截單，不能定版：預購期間可能還有人訂新的品項，退卡期限也會從定版當天開始算'

// 不能定版的原因；可以定版回傳 null（「有人訂購的品項都已定價」另外由 API 檢查）
export const LOCK_DRAFT_MESSAGE = '這盒還沒公開給群友，不能定版'
export const LOCK_ARCHIVED_MESSAGE = '這盒已封存，要改價請先取消封存'

// - 準備中：還沒公開（可能也還沒填截單時間），不能定版
// - 已封存：不再變動，定版和解除定版都不行（priceUnlockDenial）
export function priceLockDenial(box: BoxForLock, now: Date = new Date()): string | null {
    if (box.status === 'DRAFT') return LOCK_DRAFT_MESSAGE
    if (box.status === 'ARCHIVED') return LOCK_ARCHIVED_MESSAGE
    if (box.closeAt && now <= new Date(box.closeAt)) return LOCK_BEFORE_CLOSE_MESSAGE
    return null
}

// 截單後、還沒公布配卡就定版：要先提醒退卡期限
export function isEarlyLock(box: BoxForLock, now: Date = new Date()) {
    return priceLockDenial(box, now) === null && !box.allocatedAt
}

// 解除定版的狀態限制（已有人結帳不能解除另外在 API 檢查）
export function priceUnlockDenial(box: { status?: string }): string | null {
    return box.status === 'ARCHIVED' ? LOCK_ARCHIVED_MESSAGE : null
}
