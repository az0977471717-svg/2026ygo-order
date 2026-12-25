// 速率限制的數字與小工具（純函式，方便測試；實際計次在 rate-limit.ts）

// 群友改資料：每個帳號每分鐘最多幾次（正常操作一分鐘頂多幾次，60 只擋明顯異常）
export const PLAYER_WRITE_LIMIT = 60

export const rateLimitKey = (scope: string, id: string) => `${scope}:${id}`

// 每分鐘重算：到下一分鐘開始還要等幾秒（至少 1 秒）
export function retryAfterSeconds(now: Date): number {
    return Math.max(1, 60 - now.getUTCSeconds())
}
