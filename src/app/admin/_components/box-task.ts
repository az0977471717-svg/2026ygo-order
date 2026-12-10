'use client'

import { BUSY_HEADER, RENEW_MS, type BusyInfo, type BusyTask } from '@/lib/box/box-busy-rules'

// 長時間操作的瀏覽器端（伺服器端見 lib/box/box-busy）：
// - start：向伺服器登記「這台正在做」，別台正在做就回傳對方的資料
// - 每 RENEW_MS 回報一次（順便帶進度）；回報失敗（休眠超過 1 分鐘被別台接手）→ lost，做的那邊要停
// - end：做完 / 停止；關分頁時用 keepalive 送出
// 這台正在做的憑證記在 tokens，同一台的請求（補圖存圖、匯入、看狀態）帶上 busyHeaders 放行

const tokens = new Map<string, string>()

export const busyHeaders = (code: string): Record<string, string> => {
    const t = tokens.get(code)
    return t ? { [BUSY_HEADER]: t } : {}
}

const api = (code: string) => `/api/admin/boxes/${encodeURIComponent(code)}/busy`

export class BoxTask {
    lost = false
    private progress: string | null = null
    private timer: ReturnType<typeof setInterval>
    private ended = false
    private lastRenewAt = Date.now()
    private onPageHide = () => this.end(true)

    private constructor(
        readonly code: string,
        readonly token: string
    ) {
        tokens.set(code, token)
        this.timer = setInterval(() => void this.renew(), RENEW_MS)
        window.addEventListener('pagehide', this.onPageHide)
    }

    // 回傳 BoxTask = 開始了；BusyInfo = 別台正在做；失敗丟出錯誤
    static async start(code: string, task: BusyTask): Promise<BoxTask | BusyInfo> {
        const res = await fetch(api(code), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ task }),
        })
        const data = await res.json().catch(() => ({}))
        if (res.status === 409 && data.busy) return data.busy as BusyInfo
        if (!data.success) throw new Error(data.error ?? '無法開始，請確認網路狀態')
        return new BoxTask(code, data.token)
    }

    setProgress(p: string) {
        this.progress = p
    }

    private async renew() {
        if (this.ended) return
        try {
            const data = await fetch(api(this.code), {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json', [BUSY_HEADER]: this.token },
                body: JSON.stringify({ progress: this.progress }),
            }).then((r) => r.json())
            if (data.success && !data.alive) this.lost = true
            if (data.success && data.alive) this.lastRenewAt = Date.now()
        } catch {
            // 斷網：下次再試；超過 1 分鐘伺服器那邊會自動失效，回來時就會知道 lost
        }
    }

    // 確認還是這台在做（每一步之前呼叫）：平常不多發請求；太久沒回報成功（休眠醒來、計時器被暫停）才馬上問一次
    async check(): Promise<boolean> {
        if (!this.lost && Date.now() - this.lastRenewAt > RENEW_MS + 5_000) await this.renew()
        return !this.lost
    }

    end(keepalive = false) {
        if (this.ended) return
        this.ended = true
        clearInterval(this.timer)
        window.removeEventListener('pagehide', this.onPageHide)
        if (tokens.get(this.code) === this.token) tokens.delete(this.code)
        void fetch(api(this.code), { method: 'DELETE', headers: { [BUSY_HEADER]: this.token }, keepalive }).catch(() => {})
    }
}

export const isBusyInfo = (x: BoxTask | BusyInfo): x is BusyInfo => !(x instanceof BoxTask)
