import 'server-only'

import { YUGIPEDIA_API, YUGIPEDIA_BATCH, chunk, isSetCardNumber, isYugipediaImageUrl, jaNameOf, pickBoxCoverImage, pickGalleryFile, sameJaName, setCodeOf } from './yugipedia'
import { UserFacingError } from '@/lib/core/user-facing-error'

// 「補參考卡圖」的 Yugipedia 連線（只在伺服器端使用，規則見 yugipedia）
// 對對方網站的節制：
// - 一盒一次查完：卡號 → 卡名、卡名頁的日文卡名、卡圖頁的圖檔、圖片網址，都是一次 50 頁的批次查詢，一盒約 70 張只要十幾個請求
// - 請求一個接一個送、中間停一下；只讀原始資料（不叫對方重新產生頁面）
// - 對方擋我們或出問題（429 請求太多、403 拒絕、5xx）丟 YugipediaBlocked，整批停下，不繼續打

const TIMEOUT_MS = 20_000
const GAP_MS = 500
const MAX_CONTINUE = 20 // 卡圖頁的圖檔清單分頁上限（舊卡圖檔多，通常幾頁就完）
export const MAX_IMAGE_BYTES = 3 * 1024 * 1024
export const UA = 'card-preorder-import/1.0 (group buying reference card image)'

export class YugipediaBlocked extends UserFacingError {}

const isBlocked = (status: number) => status === 429 || status === 403 || status >= 500
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

type Query = {
    continue?: Record<string, string>
    query?: {
        normalized?: { from: string; to: string }[]
        redirects?: { from: string; to: string }[]
        pages?: {
            title: string
            missing?: boolean
            images?: { title: string }[]
            imageinfo?: { url?: string }[]
            revisions?: { slots?: { main?: { content?: string } } }[]
        }[]
        allpages?: { title: string }[]
        allimages?: { name: string; url?: string }[]
    }
}

let lastCall = 0
async function api(params: Record<string, string>): Promise<Query> {
    const wait = lastCall + GAP_MS - Date.now()
    if (wait > 0) await sleep(wait)
    lastCall = Date.now()
    const qs = new URLSearchParams({ ...params, format: 'json', formatversion: '2' })
    let res: Response
    try {
        res = await fetch(`${YUGIPEDIA_API}?${qs}`, {
            headers: { 'User-Agent': UA },
            redirect: 'error',
            signal: AbortSignal.timeout(TIMEOUT_MS),
            cache: 'no-store',
        })
    } catch {
        throw new YugipediaBlocked('連不上 Yugipedia')
    }
    if (isBlocked(res.status)) throw new YugipediaBlocked(`Yugipedia 暫時拒絕（HTTP ${res.status}）`)
    if (!res.ok) throw new Error(`Yugipedia HTTP ${res.status}`)
    return res.json()
}

// 把查詢用的標題對回最後的頁面標題（MediaWiki 會先正規化、再跟隨轉址）
function resolver(q: Query) {
    const norm = new Map((q.query?.normalized ?? []).map((n) => [n.from, n.to]))
    const redir = new Map((q.query?.redirects ?? []).map((r) => [r.from, r.to]))
    return (title: string) => {
        const t = norm.get(title) ?? title
        return redir.get(t) ?? t
    }
}

// 卡號（大寫）→ 卡名頁標題與日文卡名（ja_name）；Yugipedia 沒有這個卡號的不在結果裡
// 卡號頁是轉到卡名頁的轉址；一次 50 頁的批次查詢，卡號、卡名頁各一輪
export async function resolveCardPages(cardNumbers: string[]): Promise<Map<string, { title: string; ja: string | null }>> {
    const titleOf = new Map<string, string>()
    for (const batch of chunk(cardNumbers, YUGIPEDIA_BATCH)) {
        const q = await api({ action: 'query', titles: batch.join('|'), redirects: '1' })
        const resolve = resolver(q)
        const missing = new Set((q.query?.pages ?? []).filter((p) => p.missing).map((p) => p.title))
        for (const c of batch) {
            const title = resolve(c)
            if (!missing.has(title) && title !== c) titleOf.set(c, title)
        }
    }
    const jaOf = new Map<string, string | null>()
    for (const batch of chunk([...new Set(titleOf.values())], YUGIPEDIA_BATCH)) {
        const q = await api({ action: 'query', prop: 'revisions', rvprop: 'content', rvslots: 'main', titles: batch.join('|'), redirects: '1' })
        const resolve = resolver(q)
        const byTitle = new Map((q.query?.pages ?? []).map((p) => [p.title, p.revisions?.[0]?.slots?.main?.content ?? '']))
        for (const n of batch) jaOf.set(n, jaNameOf(byTitle.get(resolve(n)) ?? ''))
    }
    return new Map([...titleOf].map(([c, title]) => [c, { title, ja: jaOf.get(title) ?? null }]))
}

// 這個卡盒代號在 Yugipedia 上的日版卡號（卡號頁，例 CH03-JP001…CH03-JPP05；Token 的 JPT 不算）
export async function listSetCardNumbers(setCode: string): Promise<string[]> {
    const out: string[] = []
    let cont: Record<string, string> = {}
    for (let i = 0; i < MAX_CONTINUE; i++) {
        const q = await api({ action: 'query', list: 'allpages', apnamespace: '0', apprefix: `${setCode}-JP`, aplimit: 'max', ...cont })
        out.push(...(q.query?.allpages ?? []).map((p) => p.title.toUpperCase()).filter((t) => isSetCardNumber(t, setCode)))
        if (!q.continue) break
        cont = q.continue
    }
    return [...new Set(out)]
}

// mismatch：卡號與卡名不符（卡表可能排錯），不補圖；yugipediaName：Yugipedia 上這個卡號的日文卡名（可以讓管理員套用）
export type ReferencePlan = Map<string, { url: string } | { reason: string; mismatch?: true; yugipediaName?: string }>

// 卡表的卡（卡號、日文卡名）→ 每個卡號的圖片網址或查不到的原因（key 是大寫卡號）
export async function planReferenceImages(cards: { cardNumber: string; name: string }[]): Promise<ReferencePlan> {
    const plan: ReferencePlan = new Map()
    const nameInBox = new Map(cards.map((c) => [c.cardNumber.trim().toUpperCase(), c.name]))
    const valid = [...nameInBox.keys()].filter((c) => {
        if (setCodeOf(c)) return true
        plan.set(c, { reason: '不是日版卡號' })
        return false
    })

    // 1. 卡號 → 卡名頁與日文卡名
    // 1.5 日文卡名要和卡表的一樣：卡圖只看卡號，卡表卡號排錯時補進來的會是別張卡的圖
    //     Yugipedia 沒寫日文卡名的卡無從比對，照常補
    const pages = await resolveCardPages(valid)
    const nameOf = new Map<string, string>()
    for (const c of valid) {
        const page = pages.get(c)
        const mine = nameInBox.get(c) ?? ''
        if (!page) plan.set(c, { reason: 'Yugipedia 還沒有這個卡號' })
        else if (page.ja && !sameJaName(page.ja, mine))
            plan.set(c, { reason: `卡表是「${mine}」，Yugipedia 的 ${c} 是「${page.ja}」`, mismatch: true, yugipediaName: page.ja })
        else nameOf.set(c, page.title)
    }

    // 2. 卡圖頁（Card Gallery:卡名）的圖檔清單 → 挑這一盒日版的圖
    const filesOf = new Map<string, string[]>()
    const galleries = [...new Set(nameOf.values())].map((n) => `Card Gallery:${n}`)
    for (const batch of chunk(galleries, YUGIPEDIA_BATCH)) {
        let cont: Record<string, string> = {}
        for (let i = 0; i < MAX_CONTINUE; i++) {
            const q = await api({ action: 'query', prop: 'images', imlimit: 'max', titles: batch.join('|'), ...cont })
            for (const p of q.query?.pages ?? []) {
                const list = filesOf.get(p.title) ?? []
                list.push(...(p.images ?? []).map((im) => im.title))
                filesOf.set(p.title, list)
            }
            if (!q.continue) break
            cont = q.continue
        }
    }
    const fileOf = new Map<string, string>()
    for (const [c, name] of nameOf) {
        const file = pickGalleryFile(filesOf.get(`Card Gallery:${name}`) ?? [], setCodeOf(c)!)
        if (file) fileOf.set(c, file)
        else plan.set(c, { reason: `Yugipedia 還沒有這一盒的日版卡圖（${name}）` })
    }

    // 3. 圖檔 → 圖片網址
    const urlOf = new Map<string, string>()
    for (const batch of chunk([...new Set(fileOf.values())], YUGIPEDIA_BATCH)) {
        const q = await api({ action: 'query', prop: 'imageinfo', iiprop: 'url', titles: batch.join('|') })
        const resolve = resolver(q)
        const byTitle = new Map((q.query?.pages ?? []).map((p) => [p.title, p.imageinfo?.[0]?.url]))
        for (const f of batch) {
            const url = byTitle.get(resolve(f))
            if (url && isYugipediaImageUrl(url)) urlOf.set(f, url)
        }
    }
    for (const [c, file] of fileOf) {
        const url = urlOf.get(file)
        plan.set(c, url ? { url } : { reason: '讀不到圖片網址' })
    }
    return plan
}

// 依卡盒代號在 Yugipedia 找官方卡包／卡盒封面圖（例 RV02 → RV02-BoosterJP.png）；找不到回傳 null
export async function findYugipediaBoxCover(boxCode: string): Promise<{ name: string; url: string } | null> {
    const code = boxCode.trim().toUpperCase()
    if (!/^[A-Z0-9]{2,12}$/.test(code)) return null
    const q = await api({ action: 'query', list: 'allimages', aiprefix: `${code}-`, ailimit: '30' })
    return pickBoxCoverImage(q.query?.allimages ?? [], code)
}

// 代抓圖片（瀏覽器不能直接讀對方的圖做縮圖，由伺服器轉交）；只接受 Yugipedia 的原圖網址
export async function fetchYugipediaImage(url: string): Promise<{ body: ArrayBuffer; contentType: string }> {
    if (!isYugipediaImageUrl(url)) throw new UserFacingError('圖片網址不正確')
    let res: Response
    try {
        res = await fetch(url, { headers: { 'User-Agent': UA }, redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS), cache: 'no-store' })
    } catch {
        throw new YugipediaBlocked('連不上 Yugipedia 圖片空間')
    }
    if (isBlocked(res.status)) throw new YugipediaBlocked(`Yugipedia 暫時拒絕（HTTP ${res.status}）`)
    const contentType = (res.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase()
    if (!res.ok || !/^image\/(png|jpeg)$/.test(contentType)) throw new UserFacingError(`圖片讀取失敗（HTTP ${res.status}）`)
    if (Number(res.headers.get('content-length') ?? 0) > MAX_IMAGE_BYTES) throw new UserFacingError('圖片太大')
    const body = await readLimited(res, MAX_IMAGE_BYTES)
    if (!body) throw new UserFacingError('圖片太大')
    if (body.byteLength === 0) throw new UserFacingError('圖片大小不正確')
    return { body, contentType }
}

// 邊下載邊數大小：對方沒給 Content-Length（分段傳送）時，超過上限就中止，不會整個讀進記憶體才發現太大
// 超過上限回傳 null
async function readLimited(res: Response, max: number): Promise<ArrayBuffer | null> {
    if (!res.body) return new ArrayBuffer(0)
    const reader = res.body.getReader()
    const chunks: Uint8Array[] = []
    let size = 0
    for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        size += value.byteLength
        if (size > max) {
            await reader.cancel()
            return null
        }
        chunks.push(value)
    }
    const out = new Uint8Array(size)
    let offset = 0
    for (const c of chunks) {
        out.set(c, offset)
        offset += c.byteLength
    }
    return out.buffer
}
