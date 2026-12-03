import 'server-only'

import { guessOfficialUrl } from './official-url'

// 新增卡盒時從 wiki 選了卡盒、讀到略號後：確認官方商品頁（代號小寫的網址）存在才帶入
// - 只連官方網站固定的網址（guessOfficialUrl 組出來的），不跟隨轉址
// - 只看狀態碼，不讀內容；連不上、逾時、不是 200 都當作找不到（回 null，管理員可以自己貼）
const TIMEOUT_MS = 8_000

export async function findOfficialProductUrl(code: string): Promise<string | null> {
    const url = guessOfficialUrl(code)
    if (!url) return null
    try {
        const res = await fetch(url, {
            method: 'HEAD',
            headers: { 'User-Agent': 'card-preorder-import/1.0 (group buying product page check)' },
            redirect: 'error',
            signal: AbortSignal.timeout(TIMEOUT_MS),
            cache: 'no-store',
        })
        return res.status === 200 ? url : null
    } catch {
        return null
    }
}
