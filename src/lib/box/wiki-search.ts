// 匯入卡表時找遊戯王カードWiki 的卡盒頁面：搜尋字、解析搜尋結果、排序（純邏輯，實際連線在 wiki-fetch 的 searchWikiPacks）
// 做法：用 wiki 自己的站內搜尋（cmd=search），搜尋結果裡名稱是《卡名》的是單卡頁，其他的就是卡盒等頁面
// - 卡號開頭（例：IMPH）：先搜第一張卡 IMPH-JP001，只會出現收錄它的卡盒頁和單卡頁，最準；找不到（例：從 JP000 開始）再搜 IMPH 本身
// - 其他（卡盒英文 / 日文名稱等）：照原文搜，名稱完全相同、包含搜尋字的排前面
// 讀的是 wiki 的搜尋結果網頁，不是正式介面；wiki 改版可能讀不到，匯入頁保留直接貼網址

export const WIKI_ORIGIN = 'https://yugioh-wiki.net'
export const WIKI_SEARCH_MAX = 8

export type WikiPack = { title: string; url: string }

// 卡號開頭：只有英數字、含英文字母（純數字的像 1307 不是卡號開頭）
const isCardPrefix = (q: string) => /^[a-z0-9]+$/i.test(q) && /[a-z]/i.test(q)

export function wikiSearchWords(query: string): string[] {
    const q = query.trim().replace(/\s+/g, ' ')
    if (!q) return []
    if (isCardPrefix(q)) {
        const prefix = q.toUpperCase()
        return [`${prefix}-JP001`, prefix]
    }
    return [q]
}

const decodeEntities = (s: string) =>
    s
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&#0?39;/g, "'")
        .replace(/&nbsp;/g, ' ')
        .replace(/&amp;/g, '&')

// 搜尋結果網頁 → 頁面清單（去掉《卡名》的單卡頁、重複的頁面）
// 結果的連結長這樣：/index.php?cmd=read&amp;page=IMMORTAL%20PHOENIX&amp;word=IMPH-JP001
// page 保持 wiki 原本的編碼（日文頁名是 EUC-JP 的百分比編碼），直接接成 https://yugioh-wiki.net/?頁名
export function parseWikiSearchResults(html: string): WikiPack[] {
    const seen = new Set<string>()
    const packs: WikiPack[] = []
    for (const m of html.matchAll(/<a\s[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi)) {
        const query = decodeEntities(m[1]).split('?')[1] ?? ''
        const params = query.split('&')
        if (!params.includes('cmd=read')) continue
        const page = params.find((p) => p.startsWith('page='))?.slice(5)
        if (!page || seen.has(page)) continue
        const title = decodeEntities(m[2].replace(/<[^>]+>/g, '')).trim()
        // 《卡名》是單卡頁；PukiWiki/…、:config 之類是 wiki 系統頁
        if (!title || title.startsWith('《') || /^(PukiWiki\b|:)/i.test(title)) continue
        seen.add(page)
        packs.push({ title, url: `${WIKI_ORIGIN}/?${page}` })
    }
    return packs
}

// 比對用：全形半形統一、不分大小寫、忽略空白
const norm = (s: string) => s.normalize('NFKC').toLowerCase().replace(/\s+/g, '')

// 排序並取前幾筆：名稱完全相同 > 包含搜尋字 > 其他（同一級維持 wiki 的順序）；有吻合的就只留吻合的
export function pickWikiPacks(packs: WikiPack[], query: string, max = WIKI_SEARCH_MAX): WikiPack[] {
    const q = norm(query)
    const score = (title: string) => {
        const t = norm(title)
        return t === q ? 0 : q && t.includes(q) ? 1 : 2
    }
    const ranked = packs.map((p, i) => ({ p, i, s: score(p.title) })).sort((a, b) => a.s - b.s || a.i - b.i)
    const matched = ranked.filter((x) => x.s < 2)
    return (matched.length > 0 ? matched : ranked).slice(0, max).map((x) => x.p)
}

// 卡盒頁開頭的說明（例：「2026年11月21日発売。　略号は「RV02」。」）→ 發售日與略號（卡號開頭）
// 新增卡盒時從 wiki 選了卡盒，用來自動帶入發售日和卡盒代號；讀不到或格式不對就回 null，讓管理員自己填
// 取頁面裡第一個「YYYY年M月D日発売」（後面的段落可能提到其他卡盒的發售日）；不存在的日期（例：2月30日）不算
export type WikiPackInfo = { releaseDate: string | null; code: string | null }

export function parseWikiPackInfo(text: string): WikiPackInfo {
    const t = text.normalize('NFKC')
    let releaseDate: string | null = null
    const d = t.match(/(\d{4})年\s*(\d{1,2})月\s*(\d{1,2})日\s*発売/)
    if (d) {
        const [y, m, day] = [Number(d[1]), Number(d[2]), Number(d[3])]
        const date = new Date(Date.UTC(y, m - 1, day))
        if (date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === day) {
            releaseDate = `${y}-${String(m).padStart(2, '0')}-${String(day).padStart(2, '0')}`
        }
    }
    const c = t.match(/略号は「([A-Za-z0-9]{1,32})」/)
    return { releaseDate, code: c ? c[1].toUpperCase() : null }
}
