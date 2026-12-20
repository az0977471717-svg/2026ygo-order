// 輪詢與快取的時間參數（前台與後端共用，此檔不可 import prisma）
// 這些數字直接影響 Vercel 用量（Fluid Active CPU：每次請求都要跑伺服器函式），要省用量或要反應快一點都在這裡調
//
// 不在這裡的：長時間操作（補參考卡圖、匯入）的續約間隔與逾時互相綁定，續約一定要比逾時短，
// 留在 lib/box/box-busy-rules.ts（RENEW_MS）一起調，避免只改一邊

// proxy.ts 每個請求都先查維護狀態：伺服器記憶體快取多久
// 拉長 = 少查資料庫、省 CPU；代價是開 / 關維護後最多這麼久才對所有人生效（切換的那台立刻生效）
// 建議 30 秒 ~ 2 分鐘
export const MAINTENANCE_CACHE_MS = 60_000

// 已開著的頁面多久檢查一次維護狀態（只在畫面在前景時查；從背景切回來會立刻查一次）
// 維護期間 API 回 503（錯誤訊息寫系統維護中），換頁會直接看到維護畫面，所以這個間隔只影響「開著不動」的頁面多久自動切過去
// 建議 1 ~ 5 分鐘
export const MAINTENANCE_POLL_MS = 120_000

// 後台頁首的維護橫幅多久更新一次（只在前景；切換維護的那台會立刻更新）
export const MAINTENANCE_BANNER_POLL_MS = 120_000

// 卡盒設定頁多久查一次「別台裝置是否正在做長時間操作」（只在前景；切回來會立刻查一次）
// 要比長時間操作的逾時（約 1 分鐘）短，別台做完或中斷時這頁才會及時解鎖
export const BOX_BUSY_POLL_MS = 15_000

// 只在畫面在前景時執行的定時器：背景分頁、手機鎖屏時不打 API；切回前景立刻執行一次
// 回傳停止函式（給 useEffect 的 cleanup 用）
export function pollWhileVisible(fn: () => void, intervalMs: number): () => void {
    const tick = () => {
        if (document.visibilityState === 'visible') fn()
    }
    const timer = window.setInterval(tick, intervalMs)
    const onVisible = () => {
        if (document.visibilityState === 'visible') fn()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
        window.clearInterval(timer)
        document.removeEventListener('visibilitychange', onVisible)
    }
}

// 群友頁切到背景（例如去 LINE 看公告）超過這麼久、切回來時自動重抓一次即時資料
// 只在「回來」時打一次，背景期間不打；太短會讓來回切換的人一直重抓
export const RETURN_REFRESH_MS = 30_000

// 切回前景時要不要重抓：離開超過 minHiddenMs 才算（hiddenAt = 切到背景的時間，null = 沒離開過）
export function shouldRefreshOnReturn(hiddenAt: number | null, now: number, minHiddenMs = RETURN_REFRESH_MS) {
    return hiddenAt !== null && now - hiddenAt >= minHiddenMs
}
