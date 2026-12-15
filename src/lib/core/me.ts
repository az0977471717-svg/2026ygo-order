import 'client-only'
import { notify } from '@/app/_components/dialog'

// 前端取得目前登入者（呼叫 /api/me）；未登入回傳 null
// 同頁面多個元件同時呼叫時（例如 /help），短時去重避免重複打 /api/me

export type Me = {
    id: string
    lineUserId: string
    lineDisplayName: string
    groupNickname: string | null
    role: string
    status: string
}

export type MeResult = { ok: true; user: Me | null } | { ok: false }

const CACHE_MS = 1500
let inflight: Promise<MeResult> | null = null
let cached: { at: number; res: MeResult } | null = null

export async function loadMeResult(): Promise<MeResult> {
    const now = Date.now()
    if (cached && cached.res.ok && now - cached.at < CACHE_MS) return cached.res
    if (inflight) return inflight
    inflight = (async () => {
        try {
            const res = await fetch('/api/me')
            if (!res.ok) return { ok: false } as const
            const data = await res.json()
            const result: MeResult = data.success ? { ok: true, user: data.user } : { ok: false }
            if (result.ok) cached = { at: Date.now(), res: result }
            return result
        } catch (e) {
            console.error(e)
            return { ok: false } as const
        } finally {
            inflight = null
        }
    })()
    return inflight
}

export async function loadMe(): Promise<Me | null> {
    const r = await loadMeResult()
    return r.ok ? r.user : null
}

export async function logout() {
    cached = null
    inflight = null
    try {
        const res = await fetch('/api/auth/logout', { method: 'POST' })
        if (!res.ok) {
            await notify('登出失敗，請稍後再試', { title: '操作失敗' })
            return
        }
        // 刻意整頁重新載入回大廳，清除所有頁面暫存的登入狀態
        window.location.assign(new URL('/', window.location.origin))
    } catch (e) {
        console.error(e)
        await notify('登出失敗，請確認網路狀態', { title: '操作失敗' })
    }
}
