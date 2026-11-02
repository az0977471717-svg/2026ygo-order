// 前端取得目前登入者（呼叫 /api/me）；未登入回傳 null

export type Me = {
    id: string
    lineUserId: string
    lineDisplayName: string
    groupNickname: string | null
    role: string
    status: string
}

export async function loadMe(): Promise<Me | null> {
    try {
        const res = await fetch('/api/me')
        const data = await res.json()
        return data.success ? data.user : null
    } catch (e) {
        console.error(e)
        return null
    }
}

export async function logout() {
    await fetch('/api/auth/logout', { method: 'POST' })
    // 刻意整頁重新載入回大廳，清除所有頁面暫存的登入狀態
    window.location.assign(new URL('/', window.location.origin))
}

export const LINE_LOGIN_URL = '/api/auth/line/login'
