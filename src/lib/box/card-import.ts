// 卡表匯入的解析（前台預覽、後台 API 共用；此檔不可 import prisma）
// 支援兩種輸入：
// 1. 遊戯王カードWiki（yugioh-wiki.net）「収録カードリスト」的文字：
//      IMPH-JP002 《太陽神の処刑人－マキュラ》 Super,Secret,Prismatic Secret
//      IMPH-JP003 《太陽神の殺戮機－ギル・ガース》            ← 沒寫稀有度 = Normal
//      IMPH-JP030 《…》 Ultra,Secret,Prismatic Secret(Overframe)  ← Overframe 當成獨立品項 OF
//    ＋1 再錄卡（JPS01…）、其他字母開頭的卡號（例 CH03-JPP01）一起匯入；Token（JPT01…）不匯入
// 2. JSON 陣列（例如請 Gemini 整理的）：可以包在 ```json 區塊裡、欄位名稱可以是常見的別名、
//    稀有度可以是陣列或「UR/SER」「UR, SER」這種字串

import { COMMON_RARITIES } from './rarity'

export type ImportRow = {
    cardNumber: string
    name: string // 日文卡名
    nameZh: string | null // 中文卡名（預覽時查詢百鴿後填入，可手動修改）
    imageUrl: string | null
    rarities: string[] // 已轉成系統縮寫；不認得的保留原文
    unknownRarities: string[] // 不認得的稀有度（預覽時以黃色提醒）
}

// 匯入預覽回傳的一列：多帶資料庫裡同卡號的現況，讓管理員決定中文名要不要覆蓋
// - existing：null = 新卡；有值 = 卡盒裡已有這張卡（zh = 目前的中文名）
// - incomingZh：這次讀到的中文名（貼上的資料有寫就用，否則是百鴿查到的）；null = 沒有
// - nameZh：預設值 = 已有中文名就保留原本的，沒有才填 incomingZh；管理員可在預覽修改
export type PreviewRow = ImportRow & {
    existing: { zh: string | null } | null
    incomingZh: string | null
}

// 稀有度寫法 → 系統縮寫（比對時忽略大小寫、空白、連字號、底線、撇號）
const RARITY_ALIASES: Record<string, string> = {
    normal: 'N',
    ノーマル: 'N',
    nrare: 'NR',
    normalrare: 'NR',
    ノーマルレア: 'NR',
    rare: 'R',
    レア: 'R',
    super: 'SR',
    superrare: 'SR',
    スーパー: 'SR',
    スーパーレア: 'SR',
    ultra: 'UR',
    ultrarare: 'UR',
    ウルトラ: 'UR',
    ウルトラレア: 'UR',
    ultimate: 'UTR',
    ultimaterare: 'UTR',
    レリーフ: 'UTR',
    secret: 'SER',
    secretrare: 'SER',
    sec: 'SER',
    シークレット: 'SER',
    シークレットレア: 'SER',
    prismaticsecret: 'PSER',
    prismaticsecretrare: 'PSER',
    プリズマティックシークレット: 'PSER',
    プリズマティックシークレットレア: 'PSER',
    quartercenturysecret: 'QCSER',
    quartercenturysecretrare: 'QCSER',
    クォーターセンチュリーシークレット: 'QCSER',
    クォーターセンチュリーシークレットレア: 'QCSER',
    holographic: 'HR',
    holographicrare: 'HR',
    ホログラフィック: 'HR',
    ホログラフィックレア: 'HR',
    collectors: 'CR',
    collectorsrare: 'CR',
    コレクターズ: 'CR',
    コレクターズレア: 'CR',
    gold: 'GR',
    goldrare: 'GR',
    ゴールド: 'GR',
    ゴールドレア: 'GR',
    extrasecret: 'ESR',
    extrasecretrare: 'ESR',
    エクストラシークレット: 'ESR',
    エクストラシークレットレア: 'ESR',
    ultraparallel: 'UPR',
    ultraparallelrare: 'UPR',
    overframe: 'OF',
    オーバーフレーム: 'OF',
}

const aliasKey = (s: string) => s.toLowerCase().replace(/[\s\-_'’・]/g, '')

// 一個稀有度寫法 → { rarity, known }；已經是系統縮寫的直接用（統一大寫）
export function normalizeRarity(raw: string): { rarity: string; known: boolean } {
    const text = raw.trim()
    const upper = text.toUpperCase()
    if (COMMON_RARITIES.includes(upper)) return { rarity: upper, known: true }
    const alias = RARITY_ALIASES[aliasKey(text)]
    if (alias) return { rarity: alias, known: true }
    return { rarity: text, known: false }
}

// 比對用的稀有度鍵：同一種稀有度的不同寫法（Secret / SER / ser）視為同一個
// 稀有度是自由輸入、輸入什麼就建立什麼，所以匯入、編輯時要先用這個鍵找既有的品項，避免同一種稀有度建出兩個品項
export const rarityKey = (raw: string) => normalizeRarity(raw).rarity.toUpperCase()

// 把要新增的稀有度對應到既有品項的寫法：已有同一種稀有度時沿用既有的寫法（不另建品項）
export function matchExistingRarities(wanted: string[], existing: string[]): string[] {
    const byKey = new Map(existing.map((r) => [rarityKey(r), r]))
    const result: string[] = []
    for (const r of wanted) {
        const mapped = byKey.get(rarityKey(r)) ?? r
        if (!result.includes(mapped)) result.push(mapped)
    }
    return result
}

// 稀有度字串 / 陣列 → 縮寫清單；括號裡的（例如 (Overframe)）也當成稀有度
function parseRarities(input: unknown): { rarities: string[]; unknown: string[] } {
    const tokens: string[] = []
    const pushText = (text: string) => {
        // 括號內容拆出來另外處理，例：Prismatic Secret(Overframe) → Prismatic Secret、Overframe
        const inner = [...text.matchAll(/[(（]([^()（）]*)[)）]/g)].map((m) => m[1])
        const outer = text.replace(/[(（][^()（）]*[)）]/g, ',')
        for (const part of [outer, ...inner]) {
            tokens.push(...part.split(/[,、，/／|]/).map((t) => t.trim()).filter(Boolean))
        }
    }
    if (Array.isArray(input)) input.forEach((r) => typeof r === 'string' && pushText(r))
    else if (typeof input === 'string') pushText(input)

    const rarities: string[] = []
    const unknown: string[] = []
    for (const t of tokens) {
        const { rarity, known } = normalizeRarity(t)
        if (!rarities.includes(rarity)) rarities.push(rarity)
        if (!known && !unknown.includes(rarity)) unknown.push(rarity)
    }
    return { rarities, unknown }
}

// 同卡號合併（後面的卡名蓋過前面、稀有度聯集）
function mergeRows(rows: ImportRow[]): ImportRow[] {
    const map = new Map<string, ImportRow>()
    for (const r of rows) {
        const existing = map.get(r.cardNumber)
        if (!existing) {
            map.set(r.cardNumber, { ...r, rarities: [...r.rarities], unknownRarities: [...r.unknownRarities] })
            continue
        }
        existing.name = r.name || existing.name
        existing.nameZh = r.nameZh || existing.nameZh
        existing.imageUrl = r.imageUrl || existing.imageUrl
        for (const x of r.rarities) if (!existing.rarities.includes(x)) existing.rarities.push(x)
        for (const x of r.unknownRarities) if (!existing.unknownRarities.includes(x)) existing.unknownRarities.push(x)
    }
    return [...map.values()]
}

// wiki 卡表的一行：卡號（JP 或 JP＋一個字母，例 JPS、JPP；不含 Token 的 JPT）＋《卡名》＋稀有度（可省略 = Normal）
const WIKI_LINE = /([A-Z0-9]{2,8}-JP[A-SU-Z]?\d{2,4})\s*《(.+)》\s*(.*)$/
// 看起來像卡號的行（用來找出「像卡片但格式不對」的行）；Token 是刻意不匯入，不算
const CARD_NUMBER_LIKE = /[A-Za-z0-9]{2,8}-[A-Za-z]{2,3}\d{2,4}/
const TOKEN_LINE = /-JPT\d/i
const SKIPPED_TEXT_MAX = 100

// 解析結果：rows = 認出來的卡；skipped = 看起來是卡片但沒認出來的行（預覽時列出，避免漏卡沒發現）
// jsonError = 貼的是 JSON 但格式有錯（例如少逗號、沒複製完整）
export type ParseResult = { rows: ImportRow[]; skipped: string[]; jsonError: string | null }

function readWikiText(text: string): { rows: ImportRow[]; skipped: string[] } {
    const rows: ImportRow[] = []
    const skipped: string[] = []
    for (const line of text.split(/\r?\n/)) {
        const m = line.match(WIKI_LINE)
        if (!m) {
            if (CARD_NUMBER_LIKE.test(line) && !TOKEN_LINE.test(line)) skipped.push(line.trim().slice(0, SKIPPED_TEXT_MAX))
            continue
        }
        const [, cardNumber, name, rest] = m
        const parsed = parseRarities(rest.trim())
        rows.push({
            cardNumber,
            name: name.trim(),
            nameZh: null,
            imageUrl: null,
            // 沒寫稀有度的卡是 Normal
            rarities: parsed.rarities.length > 0 ? parsed.rarities : ['N'],
            unknownRarities: parsed.unknown,
        })
    }
    return { rows: mergeRows(rows), skipped }
}

export function parseWikiText(text: string): ImportRow[] {
    return readWikiText(text).rows
}

// JSON 欄位的常見別名
const pick = (item: Record<string, unknown>, keys: string[]) => {
    for (const k of keys) if (item[k] !== undefined && item[k] !== null) return item[k]
    return undefined
}
const str = (v: unknown) => (typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '')

// JSON.parse 的錯誤 → 中文說明（盡量指出第幾行）
function jsonErrorMessage(error: unknown, text: string, offset: number): string {
    const raw = error instanceof Error ? error.message : ''
    if (/end of (JSON )?input|Unterminated/i.test(raw)) return 'JSON 不完整，可能沒有複製到最後（結尾應該是 ]）'
    const pos = raw.match(/position (\d+)/)
    if (pos) {
        const line = text.slice(0, offset + Number(pos[1])).split(/\n/).length
        return `JSON 格式有錯（第 ${line} 行附近），請確認 AI 回覆的內容有完整複製，或請 AI 重新輸出一次`
    }
    return 'JSON 格式有錯，請確認 AI 回覆的內容有完整複製，或請 AI 重新輸出一次'
}

function readJsonCards(text: string): { rows: ImportRow[]; skipped: string[] } | { error: string } | null {
    // 去掉 ```json 區塊標記與前後說明文字，取第一個 [ 到最後一個 ]
    const start = text.indexOf('[')
    const end = text.lastIndexOf(']')
    if (start === -1) return null
    if (end <= start) return { error: 'JSON 不完整，可能沒有複製到最後（結尾應該是 ]）' }
    let data: unknown
    try {
        data = JSON.parse(text.slice(start, end + 1))
    } catch (e) {
        return { error: jsonErrorMessage(e, text, start) }
    }
    if (!Array.isArray(data)) return null

    const rows: ImportRow[] = []
    const skipped: string[] = []
    data.forEach((raw, i) => {
        if (!raw || typeof raw !== 'object') return
        const item = raw as Record<string, unknown>
        const cardNumber = str(pick(item, ['cardNumber', 'card_number', 'number', 'code', '卡號', 'カード番号']))
        const name = str(pick(item, ['name', 'jpName', 'jp_name', 'nameJp', '日文名', '卡名', 'カード名']))
        if (!cardNumber || !name) {
            const missing = [!cardNumber && '卡號', !name && '日文卡名'].filter(Boolean).join('、')
            skipped.push(`第 ${i + 1} 筆缺少${missing}：${JSON.stringify(item).slice(0, SKIPPED_TEXT_MAX)}`)
            return
        }
        const parsed = parseRarities(pick(item, ['rarities', 'rarity', '稀有度', 'レアリティ']))
        rows.push({
            cardNumber,
            name,
            nameZh: str(pick(item, ['nameZh', 'name_zh', 'cnName', 'cn_name', '中文名', '中文卡名'])) || null,
            imageUrl: str(pick(item, ['imageUrl', 'image_url', 'image', 'img', '卡圖', '圖片'])) || null,
            rarities: parsed.rarities,
            unknownRarities: parsed.unknown,
        })
    })
    return { rows: mergeRows(rows), skipped }
}

export function parseJsonCards(text: string): ImportRow[] | null {
    const result = readJsonCards(text)
    return result && 'rows' in result ? result.rows : null
}

// 自動判斷：內容像 JSON 陣列（[ { ... } ]，前後可以有說明文字、```json 標記）就用 JSON 解析，否則當成 wiki 卡表文字
// JSON 格式有錯時也試試 wiki 文字；都認不出來才回報 JSON 的錯誤
export function parseCardText(text: string): ParseResult {
    const looksLikeJson = /\[\s*\{/.test(text) || /^\s*(```(json)?\s*)?\[/i.test(text)
    if (looksLikeJson) {
        const json = readJsonCards(text)
        if (json && 'rows' in json && (json.rows.length > 0 || json.skipped.length > 0)) return { ...json, jsonError: null }
        if (json && 'error' in json) {
            const wiki = readWikiText(text)
            return wiki.rows.length > 0 ? { ...wiki, jsonError: null } : { rows: [], skipped: [], jsonError: json.error }
        }
    }
    return { ...readWikiText(text), jsonError: null }
}
