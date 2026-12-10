// 進行中的長時間操作（補參考卡圖、加入型錄的自動匯入）共用規則（伺服器與瀏覽器共用，不可 import prisma）
// 做的那台拿到一張憑證，每 RENEW_MS 回報一次延長到 LEASE_MS 之後；這段期間別的裝置不能改這盒的型錄與卡片
// 畫面上不說「鎖」，說「正在補參考卡圖，其他裝置暫時不能改」

export const LEASE_MS = 60_000
export const RENEW_MS = 20_000
// 做的那台的請求帶這個標頭放行
export const BUSY_HEADER = 'x-box-busy'

export type BusyTask = 'FILL_IMAGES' | 'IMPORT'
export const BUSY_TASK_LABELS: Record<BusyTask, string> = { FILL_IMAGES: '補參考卡圖', IMPORT: '匯入卡表' }

export type BusyInfo = {
    task: string
    userName: string | null
    device: string | null
    progress: string | null
    startedAt: string
    until: string
    mine: boolean // 這台自己在做
}

export const taskLabel = (task: string) => BUSY_TASK_LABELS[task as BusyTask] ?? '處理中'

// 還在進行（沒過期）
export const busyActive = (until: Date | string | null | undefined, now: Date = new Date()) => !!until && new Date(until).getTime() > now.getTime()

// 「10 秒前還在做」：最後一次回報 = until − LEASE_MS
export function lastSeenText(until: string, now: Date = new Date()): string {
    const sec = Math.max(0, Math.round((now.getTime() - (new Date(until).getTime() - LEASE_MS)) / 1000))
    return sec < 5 ? '剛剛還在做' : `${sec} 秒前還在做`
}

const hhmm = (iso: string) => new Date(iso).toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit', hour12: false })

// 誰、哪台、幾點開始、做到哪
export function busyWho(info: Pick<BusyInfo, 'userName' | 'device' | 'startedAt' | 'progress'>): string {
    const who = `${info.userName ?? '有人'}${info.device ? ` 的${info.device}` : ''}`
    return `${who}・${hhmm(info.startedAt)} 開始${info.progress ? `・已做 ${info.progress}` : ''}`
}

// 伺服器擋下時的訊息
export function busyMessage(info: Pick<BusyInfo, 'task' | 'userName' | 'device' | 'startedAt' | 'progress'>): string {
    return `這盒正在${taskLabel(info.task)}（${busyWho(info)}），這盒的型錄和卡片暫時不能改，這次的修改沒有存。做完或那台按停止後再試一次。`
}

// 裝置名稱（只給人看，例：iPhone、Android 手機、Windows 電腦）
export function deviceLabel(ua: string | null | undefined): string | null {
    if (!ua) return null
    const line = / Line\//i.test(ua) ? '（LINE 內）' : ''
    if (/iPhone/i.test(ua)) return `iPhone${line}`
    if (/iPad/i.test(ua)) return `iPad${line}`
    if (/Android/i.test(ua)) return `Android 手機${line}`
    if (/Windows/i.test(ua)) return 'Windows 電腦'
    if (/Macintosh|Mac OS X/i.test(ua)) return 'Mac 電腦'
    return null
}
