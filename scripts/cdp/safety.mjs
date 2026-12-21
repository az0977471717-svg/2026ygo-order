// CDP 巡檢的安全閥：只准打本機 dev 站、只准測試庫，不讀正式站與朋友站的金鑰
// - 只比對 .env.prod / .env.friend 的資料庫「主機名稱」，不讀、不印其他值
// - 任一條件不符就丟錯，整個巡檢不會開始
import fs from 'node:fs'

export const BASE_URL = 'http://localhost:3100'
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1'])

function readEnvVar(file, name) {
    if (!fs.existsSync(file)) return null
    const m = fs.readFileSync(file, 'utf8').match(new RegExp(`^${name}=["']?([^"'\\r\\n]*)`, 'm'))
    return m ? m[1] : null
}

function dbHost(file) {
    const url = readEnvVar(file, 'DATABASE_URL')
    if (!url) return null
    try {
        return new URL(url).hostname
    } catch {
        return null
    }
}

export function isLocalUrl(url) {
    try {
        return LOCAL_HOSTS.has(new URL(url).hostname)
    } catch {
        return false
    }
}

// 回傳本機 .env 裡巡檢需要的設定（R2 網域只用來辨識要攔截的請求）
export function checkSafety() {
    const local = dbHost('.env')
    if (!local) throw new Error('找不到 .env 的 DATABASE_URL')
    for (const f of ['.env.prod', '.env.friend']) {
        const h = dbHost(f)
        if (h && h === local) throw new Error(`.env 的資料庫和 ${f} 相同，拒絕執行（只准測試庫）`)
    }
    if (readEnvVar('.env', 'TEST_LOGIN') !== 'true') throw new Error('.env 沒有 TEST_LOGIN=true，無法用測試登入')
    const r2Hosts = new Set()
    for (const name of ['R2_ENDPOINT', 'R2_PUBLIC_URL']) {
        const v = readEnvVar('.env', name)
        if (v) {
            try {
                r2Hosts.add(new URL(v).hostname)
            } catch {}
        }
    }
    return { passcode: process.env.TEST_LOGIN_PASSCODE || (readEnvVar('.env', 'TEST_LOGIN_PASSCODE') ?? ''), r2Hosts }
}

// R2：.env 設的網域，加上 R2 的通用網域（預簽網址會帶 bucket 前綴）
export function isR2Host(hostname, r2Hosts) {
    if (r2Hosts.has(hostname)) return true
    return hostname.endsWith('.r2.cloudflarestorage.com') || hostname.endsWith('.r2.dev')
}

export async function checkDevServer() {
    try {
        const res = await fetch(`${BASE_URL}/api/me`, { signal: AbortSignal.timeout(15000) })
        if (res.status >= 500) throw new Error(`HTTP ${res.status}`)
    } catch (e) {
        throw new Error(`連不到 ${BASE_URL}（請先 npx next dev -p 3100）：${e.message}`)
    }
}
