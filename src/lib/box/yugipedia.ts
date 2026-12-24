// 「補參考卡圖」的 Yugipedia 規則（純邏輯，實際連線在 yugipedia-fetch）
// 用途：一鍵補群友卡盒頁的參考卡圖（日文卡面、是這一盒的版本）；只寫卡圖，不寫露天實卡照
// 路徑（MediaWiki API，一次最多查 50 頁）：
//   卡號頁（例 RV02-JP008）會轉到卡名頁 → 「Card Gallery:卡名」列出這張卡所有的圖檔
//   → 挑檔名有「-卡盒代號-JP-」的（例 DuzatheMeteorCubicVessel-RV02-JP-C.png）→ 查圖片網址
// 卡圖只看卡號：補圖前先比對卡名頁的日文卡名（ja_name）和卡表的日文卡名，不同就不補
//   （卡表的卡號排錯時，補進來的會是「正確卡號那張卡」的圖，看起來像卡圖放錯）
// 預購中的卡通常也有發售前公開的圖（檔名 -OP），可能和實卡有出入，只當參考

export const YUGIPEDIA_API = 'https://yugipedia.com/api.php'
export const YUGIPEDIA_BATCH = 50 // MediaWiki 一次最多查 50 頁

// 日版卡號 → 卡盒代號（RV02-JP008 → RV02）；不是日版卡號回 null
export function setCodeOf(cardNumber: string): string | null {
    const m = cardNumber.trim().toUpperCase().match(/^([A-Z0-9]+)-JP[A-Z]?\d+$/)
    return m ? m[1] : null
}

// 稀有度挑選順序：先挑最普通的版本；發售前公開的圖（OP）和其他特殊版本排最後
const RARITY_ORDER = ['C', 'N', 'NR', 'R', 'SR', 'UR', 'ScR', 'UtR', 'HFR', 'CR', 'PScR', 'QCScR', 'UPR', 'NPR', 'GR', 'OP']
const rank = (r: string) => {
    const i = RARITY_ORDER.indexOf(r)
    return i < 0 ? RARITY_ORDER.length - 1 : i
}

// 卡圖頁的圖檔清單 → 這一盒日版的圖檔（File:...）；沒有回 null
// 檔名格式：{卡名去符號}-{卡盒代號}-JP-{稀有度}[-後綴].png，排除遊戲畫面（-VG）、卡圖插畫（artwork）
export function pickGalleryFile(files: string[], setCode: string): string | null {
    const re = new RegExp(`-${setCode.replace(/[^A-Za-z0-9]/g, '')}-JP-([A-Za-z]+)(?:-[^.]*)?\.(?:png|jpe?g)$`, 'i')
    const found = files
        .filter((f) => f.startsWith('File:') && !/-VG|artwork/i.test(f))
        .map((f) => ({ f, m: f.match(re) }))
        .filter((x): x is { f: string; m: RegExpMatchArray } => !!x.m)
        .sort((a, b) => rank(a.m[1]) - rank(b.m[1]) || a.f.localeCompare(b.f))
    return found[0]?.f ?? null
}

// 卡名頁的原始碼 → 日文卡名（ja_name 欄位，讀音標記 {{Ruby|漢字|讀音}} 只留漢字）；沒有回 null
export function jaNameOf(wikitext: string): string | null {
    const m = wikitext.match(/^\|\s*ja_name\s*=(.*)$/m)
    if (!m) return null
    const name = m[1]
        .replace(/\{\{\s*ruby\s*\|([^|{}]*)\|[^{}]*\}\}/gi, '$1')
        .replace(/<[^>]*>/g, '')
        .trim()
    return name || null
}

// 比對用的日文卡名：全形半形統一（ＨＥＲＯ → HERO）、拿掉空白與標點（・．－ 等寫法常不一致）、英文不分大小寫
// 文字（含長音「ー」）和數字都保留
export function normalizeJaName(name: string): string {
    return name
        .normalize('NFKC')
        .replace(/[\s\p{P}\p{S}]/gu, '')
        .toLowerCase()
}

export function sameJaName(a: string, b: string): boolean {
    return normalizeJaName(a) === normalizeJaName(b)
}

// 是不是這個卡盒代號的日版卡號（CH03-JP001、CH03-JPP05 算；Token 的 JPT、其他地區、多餘字樣不算）
export function isSetCardNumber(cardNumber: string, setCode: string): boolean {
    const c = cardNumber.trim().toUpperCase()
    return setCodeOf(c) === setCode.toUpperCase() && !/-JPT\d/.test(c)
}

// 「檢查卡表」：卡表和 Yugipedia 收錄清單比對
// - missing：Yugipedia 有、卡表沒有（漏收錄）
// - extra：卡表有、Yugipedia 這幾個卡盒代號沒有（卡號打錯、匯錯盒，或 Yugipedia 還沒收錄）
// - mismatch：兩邊都有，但 Yugipedia 這個卡號的日文卡名和卡表不同（卡表卡號排錯）
// - unchecked：卡表裡不是日版卡號、無法比對的卡
// yugipedia：Yugipedia 收錄的卡號 → 日文卡名（沒寫日文卡名是 null，只能比對卡號）
export type CardListCheck<T> = {
    missing: { cardNumber: string; yugipediaName: string | null }[]
    extra: T[]
    mismatch: (T & { yugipediaName: string })[]
    unchecked: T[]
}

export function compareCardList<T extends { cardNumber: string; name: string }>(
    box: T[],
    yugipedia: Map<string, string | null>
): CardListCheck<T> {
    const result: CardListCheck<T> = { missing: [], extra: [], mismatch: [], unchecked: [] }
    const inBox = new Set<string>()
    for (const c of box) {
        const no = c.cardNumber.trim().toUpperCase()
        inBox.add(no)
        if (!setCodeOf(no)) result.unchecked.push(c)
        else if (!yugipedia.has(no)) result.extra.push(c)
        else {
            const ja = yugipedia.get(no)
            if (ja && !sameJaName(ja, c.name)) result.mismatch.push({ ...c, yugipediaName: ja })
        }
    }
    for (const [no, ja] of yugipedia) if (!inBox.has(no)) result.missing.push({ cardNumber: no, yugipediaName: ja })
    const byNumber = (a: { cardNumber: string }, b: { cardNumber: string }) => a.cardNumber.localeCompare(b.cardNumber)
    result.missing.sort(byNumber)
    result.extra.sort(byNumber)
    result.mismatch.sort(byNumber)
    return result
}

// 只接受 Yugipedia 圖片空間的原圖網址（代抓圖片時檢查，不能拿來抓別的網址）
export function isYugipediaImageUrl(url: string): boolean {
    return /^https:\/\/img\.yugipedia\.com\/[0-9a-f]\/[0-9a-f]{2}\/[A-Za-z0-9._()%!-]+\.(?:png|jpe?g)$/.test(url)
}

// 從 Yugipedia allimages 挑最適合當卡盒封面的圖片（依代號前綴，優先日版卡包 → 盒／牌組 → 海報 → 其他日版 → 英文版）
const COVER_EXCLUDE = /(?:logo|mat|playmat|sleeve|protector|token|banner|promo)/i
export function pickBoxCoverImage(images: { name: string; url?: string }[], boxCode: string): { name: string; url: string } | null {
    const code = boxCode.trim().toUpperCase()
    if (!code) return null
    const prefix = `${code}-`
    const candidates = images.filter(
        (im): im is { name: string; url: string } =>
            typeof im.url === 'string' &&
            im.name.toUpperCase().startsWith(prefix) &&
            !COVER_EXCLUDE.test(im.name) &&
            isYugipediaImageUrl(im.url)
    )
    if (candidates.length === 0) return null
    const rank = (name: string) => {
        const rest = name.slice(prefix.length)
        if (/^Booster[-_]?JP\b/i.test(rest)) return 0
        if (/^(?:Box|Deck|Pack|StructureDeck|StarterDeck)[-_]?JP\b/i.test(rest)) return 1
        if (/^Poster[-_]?JP\b/i.test(rest)) return 2
        if (/JP\b/i.test(rest)) return 3
        if (/^(?:Booster|Box|Deck|Pack)[-_]?EN\b/i.test(rest)) return 4
        return 5
    }
    candidates.sort((a, b) => rank(a.name) - rank(b.name) || a.name.length - b.name.length)
    return candidates[0]
}

export function chunk<T>(list: T[], size: number): T[][] {
    const out: T[][] = []
    for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size))
    return out
}
