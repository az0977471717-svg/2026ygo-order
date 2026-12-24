import 'server-only'

import { randomUUID } from 'node:crypto'
import { AwsClient } from 'aws4fetch'
import { after } from 'next/server'
import { runPool } from '@/lib/core/pool'
import { prisma } from '@/lib/core/prisma'
import { UserFacingError } from '@/lib/core/user-facing-error'

// Cloudflare R2 圖片儲存（只在伺服器端使用，金鑰不可傳到瀏覽器）
// 環境變數：R2_ENDPOINT、R2_ACCESS_KEY_ID、R2_SECRET_ACCESS_KEY、R2_BUCKET、R2_PUBLIC_URL
// - 上傳：伺服器產生短效上傳網址（PUT），瀏覽器直接把檔案傳到 R2，不經過 Vercel
//   網址簽進 Content-Type 與 Content-Length，瀏覽器只能傳宣告的格式與大小
// - 讀取：用公開網址（R2_PUBLIC_URL，r2.dev 或自訂網域）
// - bucket 的 CORS 要允許網站來源的 GET、PUT 與 Content-Type 標頭

const UPLOAD_EXPIRES_SECONDS = 300

type R2Config = { endpoint: string; bucket: string; publicBase: string; client: AwsClient }

let cached: R2Config | null = null

export class R2NotConfigured extends UserFacingError {
    constructor() {
        super('尚未設定圖片儲存空間（R2），請在環境變數設定 R2_ENDPOINT、R2_ACCESS_KEY_ID、R2_SECRET_ACCESS_KEY、R2_BUCKET、R2_PUBLIC_URL')
    }
}

function config(): R2Config {
    if (cached) return cached
    const { R2_ENDPOINT, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET, R2_PUBLIC_URL } = process.env
    if (!R2_ENDPOINT || !R2_ACCESS_KEY_ID || !R2_SECRET_ACCESS_KEY || !R2_BUCKET || !R2_PUBLIC_URL) throw new R2NotConfigured()
    cached = {
        endpoint: R2_ENDPOINT.replace(/\/+$/, ''),
        bucket: R2_BUCKET,
        publicBase: R2_PUBLIC_URL.replace(/\/+$/, ''),
        client: new AwsClient({ accessKeyId: R2_ACCESS_KEY_ID, secretAccessKey: R2_SECRET_ACCESS_KEY, service: 's3', region: 'auto' }),
    }
    return cached
}

const objectUrl = (c: R2Config, key: string) => `${c.endpoint}/${c.bucket}/${key.split('/').map(encodeURIComponent).join('/')}`

// 露天照片的物件 key：依卡盒分資料夾（Cloudflare 介面一盒一個資料夾，方便查看與整盒清理）
// 每次上傳用新檔名，換照片時舊網址的快取不會蓋住新照片
export function newSkuImageKey(boxId: number, skuId: number) {
    return `boxes/${boxId}/s${skuId}-${randomUUID()}.jpg`
}

// 是不是這個品項的照片 key（newSkuImageKey 產生的格式）
export function isSkuImageKey(key: string, boxId: number, skuId: number) {
    const m = key.match(/^boxes\/(\d+)\/s(\d+)-[0-9a-f-]{36}\.jpg$/)
    return !!m && Number(m[1]) === boxId && Number(m[2]) === skuId
}

// 卡圖（群友卡盒頁的縮圖，一張卡一張）的物件 key：和露天照片同一個卡盒資料夾，檔名用 c{卡片 id} 開頭區分
export function newCardImageKey(boxId: number, cardId: number) {
    return `boxes/${boxId}/c${cardId}-${randomUUID()}.jpg`
}

// 是不是這張卡的卡圖 key（newCardImageKey 產生的格式）
export function isCardImageKey(key: string, boxId: number, cardId: number) {
    const m = key.match(/^boxes\/(\d+)\/c(\d+)-[0-9a-f-]{36}\.jpg$/)
    return !!m && Number(m[1]) === boxId && Number(m[2]) === cardId
}

// 卡盒封面圖（大廳卡片右側縮圖，一盒一張）的物件 key：同一個卡盒資料夾，檔名用 cover- 開頭區分
export function newBoxCoverKey(boxId: number) {
    return `boxes/${boxId}/cover-${randomUUID()}.jpg`
}

// 是不是這盒的封面圖 key（newBoxCoverKey 產生的格式）
export function isBoxCoverKey(key: string, boxId: number) {
    const m = key.match(/^boxes\/(\d+)\/cover-[0-9a-f-]{36}\.jpg$/)
    return !!m && Number(m[1]) === boxId
}

// 公開網址 ↔ 物件 key
export function publicUrlOf(key: string) {
    return `${config().publicBase}/${key}`
}

// 不是本 bucket 公開網址時回傳 null
export function keyFromPublicUrl(url: string) {
    const prefix = `${config().publicBase}/`
    return url.startsWith(prefix) ? url.slice(prefix.length) : null
}

// 產生短效上傳網址：瀏覽器要用 PUT，並帶相同的 Content-Type 與檔案大小
export async function presignPut(key: string, contentType: string, contentLength: number) {
    const c = config()
    const signed = await c.client.sign(
        new Request(`${objectUrl(c, key)}?X-Amz-Expires=${UPLOAD_EXPIRES_SECONDS}`, {
            method: 'PUT',
            headers: { 'Content-Type': contentType, 'Content-Length': String(contentLength) },
        }),
        // allHeaders：Content-Type、Content-Length 預設不簽，要簽進去才能限制格式與大小
        { aws: { signQuery: true, allHeaders: true } }
    )
    return signed.url
}

// 伺服器直接呼叫 R2（查詢、刪除）：10 秒沒回應就放棄，不要一直等到函式逾時
const R2_TIMEOUT_MS = 10_000
async function r2Fetch(c: ReturnType<typeof config>, key: string, method: 'HEAD' | 'DELETE', what: string) {
    try {
        return await c.client.fetch(objectUrl(c, key), { method, signal: AbortSignal.timeout(R2_TIMEOUT_MS) })
    } catch (e) {
        console.error(e)
        throw new UserFacingError(`${what}失敗：連不上 R2，請稍後再試`)
    }
}

// 物件是否存在；存在時回傳大小與格式
export async function headObject(key: string) {
    const c = config()
    const res = await r2Fetch(c, key, 'HEAD', '讀取圖片資訊')
    if (res.status === 404) return null
    if (!res.ok) throw new UserFacingError(`讀取圖片資訊失敗（R2 HTTP ${res.status}）`)
    return { size: Number(res.headers.get('content-length') ?? 0), contentType: res.headers.get('content-type') ?? '' }
}

// 刪除物件；不存在也算成功
export async function deleteObject(key: string) {
    const c = config()
    const res = await r2Fetch(c, key, 'DELETE', '刪除舊圖片')
    if (!res.ok && res.status !== 404) throw new UserFacingError(`刪除舊圖片失敗（R2 HTTP ${res.status}）`)
}

// 刪除卡片、品項、卡盒後清掉 R2 上的照片，避免留下沒人用的檔案
// - 必須在資料庫交易成功「之後」才呼叫（after 在回應失敗時也會執行）
// - 在回應送出後才刪，整盒上百張也不用等；失敗只記 log，不影響刪除結果
// - 不是本 bucket 的網址（例如外部圖床）略過；沒有照片時不需要 R2 設定
// - 只刪這盒資料夾（boxes/{boxId}/）底下的檔案：卡圖網址可以手填或 JSON 匯入，可能指到別盒的照片
// - 刪之前再查一次：還有任何卡圖或露天照片在用這個網址（同盒共用、別盒引用）就不刪
export function deleteImagesAfterResponse(urls: (string | null | undefined)[], boxId: number) {
    const list = [...new Set(urls.filter((u): u is string => !!u))]
    if (list.length === 0) return
    after(async () => {
        let owned: { url: string; key: string }[]
        try {
            owned = list.flatMap((url) => {
                const key = keyFromPublicUrl(url)
                return key && isBoxImageKey(key, boxId) ? [{ url, key }] : []
            })
        } catch (e) {
            console.error('清除照片失敗（R2 未設定）', list.length, '張', e)
            return
        }
        if (owned.length === 0) return
        let inUse: Set<string>
        try {
            inUse = await imageUrlsInUse(owned.map((o) => o.url))
        } catch (e) {
            // 查不到有沒有人在用就先不刪，寧可留下沒人用的檔案
            console.error('清除照片前檢查引用失敗', owned.length, '張', e)
            return
        }
        const keys = owned.filter((o) => !inUse.has(o.url)).map((o) => o.key)
        await runPool(keys, 5, (key) => deleteObject(key).catch((e) => console.error('清除照片失敗', key, e)))
    })
}

// 是不是這盒資料夾裡、本系統產生的照片 key（卡圖 c… 或露天照片 s…）
export function isBoxImageKey(key: string, boxId: number) {
    const m = key.match(/^boxes\/(\d+)\/[cs]\d+-[0-9a-f-]{36}\.jpg$/)
    return !!m && Number(m[1]) === boxId
}

// 這些網址裡，還被卡圖或露天照片用到的
async function imageUrlsInUse(urls: string[]) {
    const [cards, skus, items] = await Promise.all([
        prisma.card.findMany({ where: { imageUrl: { in: urls } }, select: { imageUrl: true } }),
        prisma.cardSku.findMany({ where: { rutenImageUrl: { in: urls } }, select: { rutenImageUrl: true } }),
        // sale_items 上的副本（見 lib/ruten/sku-ruten）也算用到，避免刪掉歷史還指著的檔案
        prisma.saleItem.findMany({ where: { rutenImageUrl: { in: urls } }, select: { rutenImageUrl: true } }),
    ])
    return new Set([...cards.map((c) => c.imageUrl), ...skus.map((s) => s.rutenImageUrl), ...items.map((i) => i.rutenImageUrl)].filter((u): u is string => !!u))
}
