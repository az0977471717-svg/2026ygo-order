import 'server-only'

import * as OpenCC from 'opencc-js'

// 用日文卡名查詢中文卡名（只在伺服器端使用）
// - 來源：百鴿 ygocdb.com 的批次查詢 API（POST /api/v0/cardset，一次最多 100 個名稱），
//   回傳以日文卡名為鍵；text.name 是 cn_name（YGOPro 譯名，社群最常用）
// - 百鴿是簡體字，轉成繁體（只轉字形，不轉用語，例：灰流丽 → 灰流麗）
// - 只在匯入預覽時查詢，一盒約 1～2 次請求；查不到的卡（例如剛發售、還沒有譯名）不填，之後可手動補
// - 百鴿 API 標示為不穩定版，查詢失敗時不影響匯入，只是中文名留空

const ENDPOINT = 'https://ygocdb.com/api/v0/cardset'
const BATCH = 100
const TIMEOUT_MS = 15_000

const toTraditional = OpenCC.Converter({ from: 'cn', to: 'tw' })

type CardsetResponse = Record<string, { text?: { name?: string } } | undefined>

// 回傳 { names: 日文名 → 繁體中文名, failed: 是否有批次查詢失敗 }
export async function lookupZhNames(jpNames: string[]): Promise<{ names: Map<string, string>; failed: boolean }> {
    const unique = [...new Set(jpNames.filter(Boolean))]
    const names = new Map<string, string>()
    let failed = false
    for (let i = 0; i < unique.length; i += BATCH) {
        const batch = unique.slice(i, i + BATCH)
        try {
            const res = await fetch(ENDPOINT, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'User-Agent': 'card-preorder-import/1.0' },
                body: JSON.stringify({ names: batch }),
                signal: AbortSignal.timeout(TIMEOUT_MS),
                cache: 'no-store',
            })
            if (!res.ok) {
                failed = true
                continue
            }
            const data = (await res.json()) as CardsetResponse
            for (const jp of batch) {
                const cn = data?.[jp]?.text?.name
                if (typeof cn === 'string' && cn.trim()) names.set(jp, toTraditional(cn.trim()))
            }
        } catch {
            failed = true
        }
    }
    return { names, failed }
}
