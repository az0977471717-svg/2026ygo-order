import 'server-only'

import iconv from 'iconv-lite'
import { WIKI_ORIGIN, parseWikiPackInfo, parseWikiSearchResults, pickWikiPacks, wikiSearchWords, type WikiPack, type WikiPackInfo } from './wiki-search'
import { UserFacingError } from '@/lib/core/user-facing-error'

// 讀取遊戯王カードWiki（yugioh-wiki.net）的卡盒頁面轉成純文字、用站內搜尋找卡盒頁面（只在伺服器端使用）
// - 只允許 https://yugioh-wiki.net/ 的網址，避免被拿來讓伺服器去讀任意網址
// - 只在管理員按「讀取」「搜尋」時讀一次，不定期抓取
// - 依回應的 charset 轉成 UTF-8（舊版 wiki 是 EUC-JP，2026 年改版後是 UTF-8）

const ALLOWED_HOST = 'yugioh-wiki.net'
const MAX_BYTES = 3 * 1024 * 1024
const TIMEOUT_MS = 15_000

export class WikiFetchError extends UserFacingError {}

export function checkWikiUrl(input: string): URL {
    let url: URL
    try {
        url = new URL(input.trim())
    } catch {
        throw new WikiFetchError('網址格式錯誤')
    }
    if (url.protocol !== 'https:' || url.hostname !== ALLOWED_HOST) {
        throw new WikiFetchError(`只支援 ${ALLOWED_HOST} 的網址，例：https://yugioh-wiki.net/?IMMORTAL%20PHOENIX`)
    }
    return url
}

// 數字字元參照 → 字元；超出 Unicode 範圍的（例：&#99999999;）保留原文，不讓整頁解析失敗
const fromCode = (code: number, raw: string) => (Number.isInteger(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : raw)

// HTML → 純文字：區塊結尾換行、移除標籤、還原常見的 HTML 字元
function htmlToText(html: string) {
    return html
        .replace(/<(script|style)[\s\S]*?<\/\1>/gi, '')
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<\/(li|p|div|h\d|tr|dd|dt)>/gi, '\n')
        .replace(/<[^>]+>/g, '')
        .replace(/&nbsp;/g, ' ')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&#(\d+);/g, (raw, n) => fromCode(Number(n), raw))
        .replace(/&#x([0-9a-f]+);/gi, (raw, n) => fromCode(parseInt(n, 16), raw))
        .replace(/&amp;/g, '&')
}

// 邊讀邊算大小，超過上限就停止（不先把整個回應讀進記憶體）
async function readLimited(res: Response): Promise<Buffer> {
    const tooLarge = () => new WikiFetchError('頁面太大，無法讀取')
    if (Number(res.headers.get('content-length') ?? 0) > MAX_BYTES) throw tooLarge()
    if (!res.body) return Buffer.alloc(0)
    const reader = res.body.getReader()
    const chunks: Uint8Array[] = []
    let size = 0
    while (true) {
        const { done, value } = await reader.read()
        if (done) break
        size += value.byteLength
        if (size > MAX_BYTES) {
            await reader.cancel().catch(() => {})
            throw tooLarge()
        }
        chunks.push(value)
    }
    return Buffer.concat(chunks)
}

// 讀 wiki 卡盒頁面 → 純文字（給 parseCardText 解析卡表）
export async function fetchWikiText(input: string): Promise<string> {
    return htmlToText(await fetchWikiHtml(checkWikiUrl(input)))
}

// 讀 wiki 卡盒頁面的發售日與略號（新增卡盒時自動帶入，規則見 wiki-search 的 parseWikiPackInfo）
export async function fetchWikiPackInfo(input: string): Promise<WikiPackInfo> {
    return parseWikiPackInfo(await fetchWikiText(input))
}

// 用 wiki 的站內搜尋找卡盒頁面（規則見 wiki-search）；前一個搜尋字找不到才試下一個
export async function searchWikiPacks(query: string): Promise<WikiPack[]> {
    for (const word of wikiSearchWords(query)) {
        const url = new URL(`${WIKI_ORIGIN}/index.php`)
        url.search = `cmd=search&type=AND&word=${encodeURIComponent(word)}`
        const packs = pickWikiPacks(parseWikiSearchResults(await fetchWikiHtml(url)), word)
        if (packs.length > 0) return packs
    }
    return []
}

// 讀 wiki 網頁（網址要先經過 checkWikiUrl 或自己組 WIKI_ORIGIN 的網址），依編碼轉成 UTF-8 的 HTML
async function fetchWikiHtml(url: URL): Promise<string> {
    if (url.protocol !== 'https:' || url.hostname !== ALLOWED_HOST) throw new WikiFetchError(`只支援 ${ALLOWED_HOST} 的網址`)
    let res: Response
    try {
        res = await fetch(url, {
            headers: { 'User-Agent': 'card-preorder-import/1.0 (group buying card list import)' },
            redirect: 'error',
            signal: AbortSignal.timeout(TIMEOUT_MS),
            cache: 'no-store',
        })
    } catch {
        throw new WikiFetchError('讀取 wiki 失敗（連線逾時或被拒絕），可以改用「貼上卡表文字」')
    }
    if (!res.ok) throw new WikiFetchError(`讀取 wiki 失敗（HTTP ${res.status}），可以改用「貼上卡表文字」`)

    const buffer = await readLimited(res)

    // 編碼：先看回應標頭，再看 HTML 的 meta，都沒有時用 wiki 的 EUC-JP
    const head = buffer.subarray(0, 2048).toString('latin1')
    const charset =
        res.headers.get('content-type')?.match(/charset=([\w-]+)/i)?.[1] ??
        head.match(/<meta[^>]+charset=["']?([\w-]+)/i)?.[1] ??
        'euc-jp'
    return iconv.encodingExists(charset) ? iconv.decode(buffer, charset) : buffer.toString('utf8')
}
