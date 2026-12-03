// 「補參考卡圖」的 Yugipedia 規則（純邏輯，實際連線在 yugipedia-fetch）
// 用途：一鍵補群友卡盒頁的參考卡圖（日文卡面、是這一盒的版本）；只寫卡圖，露天照片只用實卡照
// 路徑（MediaWiki API，一次最多查 50 頁）：
//   卡號頁（例 RV02-JP008）會轉到卡名頁 → 「Card Gallery:卡名」列出這張卡所有的圖檔
//   → 挑檔名有「-卡盒代號-JP-」的（例 DuzatheMeteorCubicVessel-RV02-JP-C.png）→ 查圖片網址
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

// 只接受 Yugipedia 圖片空間的原圖網址（代抓圖片時檢查，不能拿來抓別的網址）
export function isYugipediaImageUrl(url: string): boolean {
    return /^https:\/\/img\.yugipedia\.com\/[0-9a-f]\/[0-9a-f]{2}\/[A-Za-z0-9._()%!-]+\.(?:png|jpe?g)$/.test(url)
}

export function chunk<T>(list: T[], size: number): T[][] {
    const out: T[][] = []
    for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size))
    return out
}
