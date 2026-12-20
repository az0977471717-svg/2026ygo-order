// 調整帳（退款 / 補收）共用的常數（前後端都可使用，此檔不可 import prisma）

// 玩家在「我的訂單」按「已收到」退款時的結清備註；已結清紀錄用它判斷是不是玩家自己確認的
// （管理員也可能在團裡訂卡，不能只看結清的人是不是訂單本人）
export const PLAYER_CONFIRM_NOTE = '玩家確認已收到'

// 補結帳（結帳後又買的剩卡）要另外記的補繳金額；null = 不記
// 金額 0（剩卡定價 $0）不記：0 元既不算退款也不算補收，會變成永遠結不掉、還會被判逾期的未結清帳
export function supplementChargeAmount(supplement: boolean, total: number): number | null {
    return supplement && total > 0 ? total : null
}
