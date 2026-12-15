import 'client-only'

// 前端取得目前登入者（呼叫 /api/me）；未登入回傳 null

export type Me = {
    id: string
    lineUserId: string
    lineDisplayName: string
    groupNickname: string | null
    role: string
    status: string
}

export type MeResult = { ok: true; user: Me | null } | { ok: false }

export async function loadMeResult(): Promise<MeResult> {
    try {
        const res = await fetch('/api/me')
        if (!res.ok) return { ok: false }
        const data = await res.json()
        return data.success ? { ok: true, user: data.user } : { ok: false }
    } catch (e) {
        console.error(e)
        return { ok: false }
    }
}

export async function loadMe(): Promise<Me | null> {
    const r = await loadMeResult()
    return r.ok ? r.user : null
}

export async function logout() {
    await fetch('/api/auth/logout', { method: 'POST' })
    // 刻意整頁重新載入回大廳，清除所有頁面暫存的登入狀態
    window.location.assign(new URL('/', window.location.origin))
}
