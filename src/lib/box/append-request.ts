// 追加開盒的送出編號：前端每次送出帶同一個編號，伺服器發現操作紀錄已有這個編號就不再追加
// （網路中斷後重送不會加兩次）。編號存在操作紀錄 afterVal.requestId，不另外開欄位

// 只接受 8 ~ 64 字的英數與連字號（crypto.randomUUID() 的格式）；不合格回 null
export function parseAppendRequestId(value: unknown): string | null {
    if (typeof value !== 'string') return null
    return /^[A-Za-z0-9-]{8,64}$/.test(value) ? value : null
}
