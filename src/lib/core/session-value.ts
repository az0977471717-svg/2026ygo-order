import { createHmac, timingSafeEqual } from 'crypto'

// 登入 cookie 的內容：「玩家 id.v登入版本.到期時間.簽章」
// - 簽章用 SESSION_SECRET 產生，玩家無法自行竄改 cookie 冒充別人
// - 登入版本對應 users.session_version：管理員「強制重新登入」時 +1，舊 cookie 立刻失效
// - 舊格式「玩家 id.到期時間.簽章」（加登入版本前發的）視為版本 0，上線時不會把大家都登出
// 純函式放這裡方便測試；讀寫 cookie 在 session.ts

export const SESSION_DAYS = 30

export type SessionValue = { userId: string; version: number }

function getSecret() {
    const secret = process.env.SESSION_SECRET
    if (!secret || secret.length < 32) {
        throw new Error('環境變數 SESSION_SECRET 未設定或長度不足 32 字元')
    }
    return secret
}

function sign(payload: string) {
    return createHmac('sha256', getSecret()).update(payload).digest('base64url')
}

export function createSessionValue(userId: string, version: number, now = Date.now()) {
    const expiresAt = now + SESSION_DAYS * 24 * 60 * 60 * 1000
    const payload = `${userId}.v${version}.${expiresAt}`
    return `${payload}.${sign(payload)}`
}

// 驗證 cookie，成功回傳玩家 id 與登入版本，失敗回傳 null
export function parseSessionValue(value: string | undefined, now = Date.now()): SessionValue | null {
    if (!value) return null
    const parts = value.split('.')
    if (parts.length !== 3 && parts.length !== 4) return null
    const legacy = parts.length === 3
    const userId = parts[0]
    const versionPart = legacy ? null : parts[1]
    const expiresAt = parts[parts.length - 2]
    const signature = parts[parts.length - 1]

    let version = 0
    if (versionPart !== null) {
        if (!/^v\d{1,9}$/.test(versionPart)) return null
        version = Number(versionPart.slice(1))
    }
    const payload = versionPart === null ? `${userId}.${expiresAt}` : `${userId}.${versionPart}.${expiresAt}`

    const expected = Buffer.from(sign(payload))
    const actual = Buffer.from(signature)
    if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return null
    if (!/^\d+$/.test(expiresAt) || now > Number(expiresAt)) return null

    return { userId, version }
}

// 登入版本對得上才算有效（資料庫的版本被 +1 後，舊 cookie 就失效）
export const sessionVersionMatches = (session: SessionValue, currentVersion: number) => session.version === currentVersion
